import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";

// Run with TEST_DATABASE_URL pointing at a test Postgres database.
// All fixtures and tables live in a unique schema, removed after the test.
test("giving feeds private, reversible ledger totals", { skip: !process.env.TEST_DATABASE_URL }, async () => {
  const schema = "test_giving_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = url.href;
  process.env.JWT_SECRET = randomUUID();
  const { pool, query } = await import("./db.js");
  const { givingRoutes } = await import("./routes/giving.js");
  const { ledgerRoutes } = await import("./routes/ledger.js");
  const sql = readFileSync(process.env.TEST_SCHEMA_FILE || new URL("../../db/schema.sql", import.meta.url), "utf8");
  await query("create schema " + schema);
  try {
    assert.equal((await query("select current_schema() as name"))[0].name, schema);
    await pool.query(sql);
    const [org, other] = await query(`insert into organizations(name,slug,trial_ends_at)
      values ('Test','test',now()),('Other','other',now()) returning id`);
    await pool.query(sql);
    const [user] = await query(`insert into users(name,email,password_hash,organization_id,role)
      values ('Tester','a@example.test','disabled',$1,'admin') returning *`, [org.id]);
    const [member, outsider] = await query(`insert into members(organization_id,full_name,membership_status)
      values ($1,'Test Giver','Member'),($2,'Other Giver','Member') returning id`, [org.id, other.id]);
    const app = new Hono();
    app.use("*", async (c, next) => { c.set("user", user); await next(); });
    app.route("/giving", givingRoutes);
    app.route("/ledger", ledgerRoutes);
    async function request(path: string, body?: unknown, status = 200) {
      const res = await app.request(path, body ? { method: "POST", body: JSON.stringify(body) } : {});
      const text = await res.text();
      assert.equal(res.status, status, text);
      return JSON.parse(text);
    }
    const cats = await request("/giving/categories");
    const gift = (name: string, amount: number) => ({
      category_id: cats.find((c: {name: string}) => c.name === name).id, amount
    });
    const received_on = "2026-09-01";
    const tithe = gift("Tithes", 100);
    const offering = gift("Offering", 10.15);
    const batch = "/giving/contributions/batch";
    const single = "/giving/contributions";
    const ledger = "/ledger?year=2026";
    await request(single, { received_on, ...tithe, donor_name: "Unlinked" }, 400);
    await request(single, { received_on, ...tithe, member_id: outsider.id }, 400);
    await request(batch, { received_on, items: [offering, tithe] }, 400);
    assert.equal((await request(ledger)).total_income, 0);
    const saved = await request(single, { received_on, ...tithe, member_id: member.id }, 201);
    await request(batch, { received_on, items: [
      offering, { ...offering, donor_name: "Visitor Name" },
      gift("Building Fund", 40), gift("Other Donations", 15)
    ] }, 201);
    const manual = { entry_date: received_on, amount: 20, category: "Tithes", entry_type: "income" };
    await request("/ledger/entries", manual, 400);
    await request("/ledger/entries", { ...manual, category: "Utilities", entry_type: "expense" }, 201);
    const report = await request(ledger);
    assert.equal(report.entries.length, 5);
    assert.equal(report.total_income, 175.30);
    assert.equal(report.monthly[0].balance, 155.30);
    assert.equal(report.closing_balance, 155.30);
    assert.equal((await request("/ledger?year=2027")).opening_balance, 155.30);
    assert.doesNotMatch(JSON.stringify(report), /Test Giver|Visitor Name/);
    const statement = "/giving/members/" + member.id + "/statement?year=2026";
    assert.equal((await request(statement)).total, 100);
    const row = report.entries.find((e: {category: string}) => e.category === "Tithes");
    await request("/ledger/entries/" + row.id + "/void", { reason: "Test" }, 400);
    await request(single + "/" + saved.id + "/void", { reason: "Correction" });
    assert.equal((await request(statement)).total, 0);
    assert.equal((await request(ledger)).total_income, 75.30);
    assert.equal((await request("/ledger?year=2027")).opening_balance, 55.30);
    user.organization_id = other.id;
    assert.equal((await request(ledger)).total_income, 0);
    user.role = "staff";
    await request(ledger, undefined, 403);
    await request("/giving/givers", undefined, 403);
  } finally {
    await query("drop schema " + schema + " cascade");
    await pool.end();
  }
});
