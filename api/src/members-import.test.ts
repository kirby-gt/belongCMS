import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { parseImportDate } from "./importDates.js";

test("import dates are read the way the importer says", () => {
  const read = (text: string, order: "dmy" | "mdy" = "dmy") => parseImportDate(text, "Date of birth", order);

  assert.equal(read("04/12/1985"), "1985-12-04");
  assert.equal(read("04/12/1985", "mdy"), "1985-04-12");
  assert.equal(read("25/12/1985"), "1985-12-25");
  assert.equal(read("25-12-1985"), "1985-12-25");
  assert.equal(read("4/12/1985 0:00", "mdy"), "1985-04-12");

  // These say which part is which, so the chosen order must not matter.
  for (const order of ["dmy", "mdy"] as const) {
    for (const text of [
      "1985-12-04", "1985/12/4", "19851204", "1985-12-04T00:00:00.000Z", "4 Dec 1985", "04-Dec-85",
      "4th December, 1985", "Dec 4, 1985", "December 4 1985", "Dec. 4th, 1985", " 1985-12-04 ",
    ]) {
      assert.equal(read(text, order), "1985-12-04", text);
    }
  }

  // Two-digit years are in the past.
  assert.equal(read("04/12/65"), "1965-12-04");
  assert.equal(read("04/12/05"), "2005-12-04");
  assert.equal(read("29/02/00"), "2000-02-29");

  assert.equal(read(""), null);
  assert.equal(read("  "), null);
  assert.throws(() => read("12/25/1985"), /Date of birth "12\/25\/1985" is not a valid day\/month\/year date/);
  assert.throws(() => read("25/12/1985", "mdy"), /month\/day\/year/);
  for (const text of ["31/04/1985", "29/02/1985", "1985-13-01", "31149", "1985", "4 Foo 1985", "unknown", "00/00/0000"]) {
    assert.throws(() => read(text), /not a valid/, text);
  }
});

// Run with TEST_DATABASE_URL pointing at a test Postgres database.
// All fixtures and tables live in a unique schema, removed after the test.
test("import, delete permissions and shared services", { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const schema = "test_import_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.searchParams.set("options", "-c search_path=" + schema);
  process.env.DATABASE_URL = url.href;
  process.env.JWT_SECRET = randomUUID();
  const { pool, query } = await import("./db.js");
  const { memberRoutes } = await import("./routes/members.js");
  const { attendanceRoutes } = await import("./routes/attendance.js");
  const { organizationRoutes } = await import("./routes/organizations.js");
  const sql = readFileSync(process.env.TEST_SCHEMA_FILE || new URL("../../db/schema.sql", import.meta.url), "utf8");
  await query("create schema " + schema);
  try {
    await pool.query(sql);
    await pool.query(sql); // it is re-applied on every deploy
    const [org, other] = await query(
      `insert into organizations(name,slug,trial_ends_at,public_intake_token)
       values ('Test','test',now(),'t1'),('Other','other',now(),'t2') returning id`
    );
    const addUser = async (role: string, orgId = org.id) =>
      (await query(
        "insert into users(name,email,password_hash,organization_id,role) values ($1,$2,'disabled',$3,$1) returning *",
        [role, `${randomUUID()}@example.test`, orgId]
      ))[0];
    const [admin, secretary, treasurer, staff, leader, outsider] = [
      await addUser("admin"), await addUser("secretary"), await addUser("treasurer"), await addUser("staff"),
      await addUser("leader"), await addUser("admin", other.id),
    ];

    const app = new Hono();
    app.use("*", async (c, next) => {
      const [user] = await query("select * from users where id = $1", [c.req.header("x-user")]);
      c.set("user", user);
      await next();
    });
    app.route("/members", memberRoutes);
    app.route("/attendance", attendanceRoutes);
    app.route("/organizations", organizationRoutes);
    const call = async (user: any, method: string, path: string, body?: unknown) => {
      const res = await app.request(path, {
        method,
        headers: { "x-user": user.id },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    };
    const importRows = async (rows: unknown[], extra = {}, user = staff) =>
      (await call(user, "POST", "/members/import", { rows, ...extra })).body;
    const member = async (name: string) =>
      (await query(
        `select m.*, to_char(date_of_birth,'YYYY-MM-DD') as date_of_birth, h.name as household
         from members m left join households h on h.id = m.household_id
         where m.full_name = $1 and m.organization_id = $2`,
        [name, org.id]
      ))[0];

    await t.test("values are read whatever their capitals and spacing", async () => {
      const res = await importRows([
        {
          full_name: " Ann Persaud ", date_of_birth: "04/12/1985", gender: "FEMALE", marital_status: "married",
          membership_status: "member ", household_name: "Persaud family", ministries: "choir; New Team",
        },
      ]);
      assert.deepEqual([res.created, res.skipped, res.error_count], [1, 0, 0]);
      const ann = await member("Ann Persaud");
      assert.equal(ann.date_of_birth, "1985-12-04");
      assert.equal(ann.gender, "Female");
      assert.equal(ann.marital_status, "Married");
      assert.equal(ann.membership_status, "Member");
      assert.equal(ann.household, "Persaud family");
      assert.equal((await query("select 1 from member_ministries where member_id = $1", [ann.id])).length, 2);
      assert.equal((await query("select new_status from member_status_history where member_id = $1", [ann.id]))[0].new_status, "Member");
    });

    await t.test("a bad row is reported and doesn't stop or damage the others", async () => {
      const res = await importRows([
        { full_name: "Before", household_name: "Shared home" },
        { full_name: "Bad date", date_of_birth: "31/02/1990" },
        { full_name: "" },
        "not a row",
        // Postgres rejects this one, after its household has been created.
        { full_name: "Bad text \u0000", household_name: "Rolled back home" },
        { full_name: "After", household_name: "Rolled back home", ministries: "Ushering" },
        { full_name: "Last", household_name: "shared HOME" },
      ]);
      assert.deepEqual(res.results.map((r: any) => r.status), ["created", "error", "error", "error", "error", "created", "created"]);
      assert.equal(res.results[1].message, 'Date of birth "31/02/1990" is not a valid day/month/year date');
      assert.equal(res.results[2].message, "Full name is required");
      assert.equal((await member("After")).household, "Rolled back home");
      assert.equal((await member("Last")).household, "Shared home");
      assert.equal((await query("select 1 from households where organization_id = $1", [org.id])).length, 3);
    });

    await t.test("sending a file again adds only the people who are missing", async () => {
      const file = [
        { full_name: "Ann Persaud", date_of_birth: "1985-12-04" },
        { full_name: "John Singh", phone: "600 1111" },
        { full_name: "John Singh", phone: "600 2222" },
        { full_name: "Fixed Later", date_of_birth: "12/25/1990" },
      ];
      assert.deepEqual((await importRows(file)).results.map((r: any) => r.status), ["skipped", "created", "created", "error"]);
      file[3].date_of_birth = "25/12/1990";
      const again = await importRows(file);
      assert.deepEqual(again.results.map((r: any) => r.status), ["skipped", "skipped", "skipped", "created"]);
      assert.equal(again.results[0].message, "Already in your member list");
      // Another church has nobody by these names yet.
      assert.equal((await importRows(file, {}, outsider)).created, 4);
    });

    await t.test("a retry sent while the first import is still running adds nobody twice", async () => {
      const file = Array.from({ length: 50 }, (_, i) => ({ full_name: `Twin ${i}`, household_name: "Twins" }));
      const runs = await Promise.all([importRows(file), importRows(file), importRows(file)]);
      assert.deepEqual(runs.map((r) => r.created).sort((a, b) => a - b), [0, 0, 50]);
      assert.equal((await query("select 1 from members where full_name like 'Twin %'")).length, 50);
    });

    await t.test("an empty or malformed import is refused", async () => {
      for (const body of [{}, { rows: [] }, { rows: "x" }, { rows: [{}], date_order: "ymd" }]) {
        assert.equal((await call(staff, "POST", "/members/import", body)).status, 400);
      }
    });

    await t.test("only an admin or secretary deletes members or changes the QR code", async () => {
      const { id } = await member("Before");
      for (const user of [treasurer, staff, leader]) {
        assert.equal((await call(user, "DELETE", `/members/${id}`)).status, 403);
        assert.equal((await call(user, "POST", "/organizations/intake/rotate")).status, 403);
        assert.equal((await call(user, "POST", "/organizations/intake/toggle", { enabled: false })).status, 403);
      }
      const [before] = await query("select public_intake_token, public_intake_enabled from organizations where id = $1", [org.id]);
      assert.deepEqual(before, { public_intake_token: "t1", public_intake_enabled: true });
      await call(outsider, "DELETE", `/members/${id}`);
      assert.ok(await member("Before"));
      assert.equal((await call(admin, "DELETE", `/members/${id}`)).status, 200);
      assert.equal(await member("Before"), undefined);
      assert.notEqual((await call(admin, "POST", "/organizations/intake/rotate")).body.public_intake_token, "t1");
      assert.equal((await call(admin, "POST", "/organizations/intake/toggle", { enabled: false })).body.public_intake_enabled, false);

      const last = await member("Last");
      assert.equal((await call(secretary, "DELETE", `/members/${last.id}`)).status, 200);
      assert.equal(await member("Last"), undefined);
      assert.equal((await call(secretary, "POST", "/organizations/intake/rotate")).status, 200);
      assert.equal((await call(secretary, "POST", "/organizations/intake/toggle", { enabled: true })).body.public_intake_enabled, true);
    });

    await t.test("people delete their own notes, and an admin deletes any", async () => {
      const { id } = await member("After");
      const add = async (user: any) => (await call(user, "POST", `/members/${id}/notes`, { body: "Called today" })).body;
      const canDelete = async (user: any) =>
        (await call(user, "GET", `/members/${id}/profile`)).body.notes.map((n: any) => n.can_delete);
      const remove = async (user: any, noteId: string) => (await call(user, "DELETE", `/members/${id}/notes/${noteId}`)).status;

      const byStaff = await add(staff);
      assert.equal(byStaff.can_delete, true);
      const byLeader = await add(leader);
      const formerStaff = await addUser("staff");
      const orphan = await add(formerStaff);
      await query("delete from users where id = $1", [formerStaff.id]);

      // Newest first: the former colleague's, the leader's, the staff member's.
      assert.deepEqual(await canDelete(staff), [false, false, true]);
      assert.deepEqual(await canDelete(admin), [true, true, true]);
      assert.equal(await remove(staff, byLeader.id), 403);
      assert.equal(await remove(staff, orphan.id), 403);
      assert.equal(await remove(outsider, byStaff.id), 404);
      assert.equal(await remove(staff, byStaff.id), 200);
      assert.equal(await remove(admin, byLeader.id), 200);
      assert.equal(await remove(admin, orphan.id), 200);
      assert.deepEqual(await canDelete(admin), []);
    });

    await t.test("opening the same service at once gives everyone the same one", async () => {
      const open = (user: any, extra = {}) =>
        call(user, "POST", "/attendance/services", { service_date: "2026-12-27", service_type: "Sunday", ...extra });
      const opened = await Promise.all(Array.from({ length: 10 }, () => open(staff)));
      assert.deepEqual(opened.map((r) => r.status), Array(10).fill(200));
      assert.equal(new Set(opened.map((r) => r.body.id)).size, 1);

      const named = await open(leader, { name: "Watch Night" });
      assert.equal(named.body.id, opened[0].body.id);
      assert.equal((await open(staff)).body.name, "Watch Night");
      assert.notEqual((await open(outsider)).body.id, opened[0].body.id);

      const midweek = await open(staff, { service_type: "Midweek" });
      const clash = await call(staff, "PATCH", `/attendance/services/${midweek.body.id}`, { service_type: "Sunday" });
      assert.equal(clash.status, 409);
      assert.equal(clash.body.error, "There is already a Sunday service on that date");
      assert.equal((await call(staff, "PATCH", `/attendance/services/${midweek.body.id}`, { service_type: "Special" })).status, 200);
    });

    await t.test("a large import finishes well inside the web server's 60-second limit", async () => {
      const rows = Array.from({ length: 1000 }, (_, i) => ({
        full_name: `Person ${i}`, date_of_birth: "04/12/1985", phone: `600${i}`, membership_status: "Member",
        household_name: `Family ${i % 300}`, ministries: "Choir,Ushering",
      }));
      const started = Date.now();
      assert.equal((await importRows(rows)).created, 1000);
      const seconds = (Date.now() - started) / 1000;
      t.diagnostic(`1,000 rows took ${seconds.toFixed(1)}s`);
      assert.ok(seconds < 20, `took ${seconds}s`);
    });
  } finally {
    await query("drop schema " + schema + " cascade");
    await pool.end();
  }
});
