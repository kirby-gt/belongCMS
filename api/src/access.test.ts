import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import jwt from "jsonwebtoken";

// Run with TEST_DATABASE_URL pointing at a test Postgres database.
// All fixtures and tables live in a unique schema, removed after the test.
test("access ends when it should, and a lost connection doesn't stop the API", { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const schema = "test_access_" + randomUUID().replaceAll("-", "");
  const url = new URL(process.env.TEST_DATABASE_URL!);
  url.searchParams.set("options", "-c search_path=" + schema);
  url.searchParams.set("application_name", schema);
  process.env.DATABASE_URL = url.href;
  process.env.JWT_SECRET = randomUUID();
  // Never send real email from a test.
  for (const key of ["RESEND_API_KEY", "PAYMENT_ALERT_EMAIL", "SIGNUP_ALERT_EMAIL"]) delete process.env[key];

  const { pool, query, withTransaction } = await import("./db.js");
  const { requireAuth, requireActiveOrg, signToken } = await import("./auth.js");
  const { authRoutes, hashToken } = await import("./routes/auth.js");
  const { teamRoutes } = await import("./routes/team.js");
  const { givingRoutes } = await import("./routes/giving.js");
  const { organizationRoutes } = await import("./routes/organizations.js");
  const sql = readFileSync(process.env.TEST_SCHEMA_FILE || new URL("../../db/schema.sql", import.meta.url), "utf8");
  await query("create schema " + schema);
  try {
    await pool.query(sql);
    const app = new Hono();
    app.route("/auth", authRoutes);
    for (const path of ["/team/*", "/organizations/*", "/giving/*"]) app.use(path, requireAuth);
    app.use("/giving/*", requireActiveOrg);
    app.route("/team", teamRoutes);
    app.route("/organizations", organizationRoutes);
    app.route("/giving", givingRoutes);
    const status = async (method: string, path: string, token: string, body?: unknown) =>
      (await app.request(path, {
        method,
        headers: { authorization: "Bearer " + token },
        body: body === undefined ? undefined : JSON.stringify(body),
      })).status;

    const [org] = await query(
      "insert into organizations(name,slug,trial_ends_at) values ('Test','test',now() + interval '9 days') returning id"
    );
    const addUser = async (role: string) => {
      const [user] = await query(
        `insert into users(name,email,password_hash,organization_id,role) values ($1,$2,'disabled',$3,$1)
         returning id, email, role, organization_id, is_superadmin`,
        [role, `${randomUUID()}@example.test`, org.id]
      );
      return { ...user, token: signToken(user as any, 0) };
    };
    const admin = await addUser("admin");

    await t.test("a token issued before session_version existed still works", async () => {
      const { token: _, ...claims } = admin;
      assert.equal(await status("GET", "/giving/givers", jwt.sign(claims, process.env.JWT_SECRET!)), 200);
    });

    await t.test("a removed user is locked out at once", async () => {
      const user = await addUser("treasurer");
      assert.equal(await status("GET", "/giving/givers", user.token), 200);
      assert.equal(await status("DELETE", `/team/users/${user.id}`, admin.token), 200);
      assert.equal(await status("GET", "/giving/givers", user.token), 401);
    });

    await t.test("a role change ends the old session; saving the same role doesn't", async () => {
      const user = await addUser("treasurer");
      await status("PATCH", `/team/users/${user.id}`, admin.token, { role: "treasurer" });
      assert.equal(await status("GET", "/giving/givers", user.token), 200);
      await status("PATCH", `/team/users/${user.id}`, admin.token, { role: "leader" });
      assert.equal(await status("GET", "/giving/givers", user.token), 401);
      // Even a current token gets the role in the database, not the one it was signed with.
      assert.equal(await status("GET", "/giving/givers", signToken({ ...user, role: "treasurer" }, 1)), 403);
    });

    await t.test("a password reset ends old sessions, and the new password signs in", async () => {
      const user = await addUser("treasurer");
      await query("insert into password_resets(user_id,token,expires_at) values ($1,$2,now() + interval '1 hour')", [
        user.id,
        hashToken("reset-me"),
      ]);
      assert.equal(await status("POST", "/auth/reset-password", "", { token: "reset-me", password: "new-password" }), 200);
      assert.equal(await status("GET", "/giving/givers", user.token), 401);
      const login = await app.request("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: user.email, password: "new-password" }),
      });
      assert.equal(await status("GET", "/giving/givers", (await login.json()).token), 200);
    });

    await t.test("a payment reference doesn't restore a canceled church, but keeps a paid one open", async () => {
      const submit = async (planStatus: string) => {
        await query(
          `update organizations set plan_status = $2, trial_ends_at = now() + interval '9 days',
             current_period_end = now() + interval '20 days' where id = $1`,
          [org.id, planStatus]
        );
        assert.equal(await status("POST", "/organizations/subscribe", admin.token, { payment_reference: "made-up" }), 200);
        return status("GET", "/giving/givers", admin.token);
      };
      assert.equal(await submit("canceled"), 402);
      assert.equal(await status("POST", "/organizations/subscribe", admin.token, { payment_reference: "again" }), 200);
      assert.equal(await status("GET", "/giving/givers", admin.token), 402);
      assert.equal(await submit("active"), 200);
      assert.equal(await submit("trialing"), 200);
    });

    // An unhandled 'error' event would fail the whole test process here.
    await t.test("losing connections, idle or mid-transaction, is survivable", async () => {
      const killOthers = "select pg_terminate_backend(pid) from pg_stat_activity where application_name = $1 and pid <> pg_backend_pid()";
      await Promise.all([query("select pg_sleep(0.1)"), query("select pg_sleep(0.1)"), query("select pg_sleep(0.1)")]);
      await query(killOthers, [schema]);
      await assert.rejects(
        withTransaction(async (client) => {
          const kill = async () => {
            await new Promise((resolve) => setTimeout(resolve, 100));
            await query(killOthers, [schema]);
          };
          await Promise.all([client.query("select pg_sleep(5)"), kill()]);
        }),
        /terminat/
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(await status("GET", "/giving/givers", admin.token), 200);
    });
  } finally {
    await query("drop schema " + schema + " cascade");
    await pool.end();
  }
});
