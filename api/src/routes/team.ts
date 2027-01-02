import { Hono } from "hono";
import { z } from "zod";
import crypto from "node:crypto";
import { query } from "../db.js";
import { requireRole, type AuthUser } from "../auth.js";
import { sendEmail, teamInviteEmail } from "../mailer.js";
import { hashToken } from "./auth.js";

export const teamRoutes = new Hono();

// Admin only, including for a secretary: anyone who can invite could give
// themselves a second login as treasurer and see the finances.
teamRoutes.use("*", requireRole("admin"));

const APP_URL = process.env.APP_URL || "http://localhost:5173";
const INVITE_DAYS = 7;
const inviteRole = z.enum(["secretary", "treasurer", "staff", "leader"]);

teamRoutes.get("/", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const [users, invites] = await Promise.all([
    query(
      `select id, name, email, role, created_at
       from users
       where organization_id = $1
       order by array_position(array['admin', 'secretary', 'treasurer', 'staff', 'leader'], role), name asc`,
      [orgId]
    ),
    query(
      `select id, name, email, role, expires_at, created_at
       from team_invites
       where organization_id = $1 and accepted_at is null and expires_at > now()
       order by created_at desc`,
      [orgId]
    ),
  ]);
  return c.json({ users, invites });
});

const inviteSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email(),
  role: inviteRole,
});

teamRoutes.post("/invites", async (c) => {
  const caller = c.get("user") as AuthUser;
  const parsed = inviteSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Invalid invite details" }, 400);
  }
  const { name, email, role } = parsed.data;

  const existingUser = await query("select id from users where lower(email) = $1", [email]);
  if (existingUser[0]) {
    return c.json({ error: "A user with that email already has an account." }, 409);
  }

  // Invalidate any prior open invite for this email in this org.
  await query(
    "delete from team_invites where organization_id = $1 and lower(email) = $2 and accepted_at is null",
    [caller.organization_id, email]
  );

  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);

  const [inviteRows, orgRows, callerRows] = await Promise.all([
    query(
      `insert into team_invites (organization_id, name, email, role, token_hash, invited_by, expires_at)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning id, name, email, role, expires_at, created_at`,
      [caller.organization_id, name, email, role, tokenHash, caller.id, expiresAt]
    ),
    query<{ name: string }>("select name from organizations where id = $1", [caller.organization_id]),
    query<{ name: string }>("select name from users where id = $1", [caller.id]),
  ]);

  const inviteUrl = `${APP_URL}/accept-invite?token=${rawToken}`;
  let emailSent = Boolean(process.env.RESEND_API_KEY); // without a key, sendEmail only logs it
  try {
    await sendEmail({
      to: email,
      ...teamInviteEmail({
        name,
        organizationName: orgRows[0]?.name || "your church",
        role,
        invitedBy: callerRows[0]?.name || "Your administrator",
        inviteUrl,
      }),
    });
  } catch (err) {
    emailSent = false;
    console.error(`[team] failed to send invite email to ${email}:`, err);
  }

  // If it wasn't emailed, the admin needs the link to pass on themselves.
  return c.json({ ...inviteRows[0], email_sent: emailSent, invite_url: emailSent ? undefined : inviteUrl }, 201);
});

teamRoutes.delete("/invites/:id", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");
  const rows = await query<{ id: string }>(
    "delete from team_invites where id = $1 and organization_id = $2 and accepted_at is null returning id",
    [id, orgId]
  );
  if (!rows[0]) return c.json({ error: "Invite not found" }, 404);
  return c.json({ ok: true });
});

const rolePatchSchema = z.object({ role: inviteRole });

teamRoutes.patch("/users/:id", async (c) => {
  const caller = c.get("user") as AuthUser;
  const id = c.req.param("id");
  const parsed = rolePatchSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "Invalid role" }, 400);
  }

  const targetRows = await query<{ id: string; role: string }>(
    "select id, role from users where id = $1 and organization_id = $2",
    [id, caller.organization_id]
  );
  const target = targetRows[0];
  if (!target) return c.json({ error: "User not found" }, 404);

  if (target.role === "admin") {
    return c.json({ error: "The church admin role cannot be changed." }, 400);
  }

  // A real change signs the user out, so the web app reloads with the right menus.
  const rows = await query(
    `update users
     set role = $3, session_version = session_version + (role is distinct from $3)::int
     where id = $1 and organization_id = $2
     returning id, name, email, role, created_at`,
    [id, caller.organization_id, parsed.data.role]
  );
  return c.json(rows[0]);
});

teamRoutes.delete("/users/:id", async (c) => {
  const caller = c.get("user") as AuthUser;
  const id = c.req.param("id");

  const targetRows = await query<{ id: string; role: string }>(
    "select id, role from users where id = $1 and organization_id = $2",
    [id, caller.organization_id]
  );
  const target = targetRows[0];
  if (!target) return c.json({ error: "User not found" }, 404);

  if (target.role === "admin") {
    const adminCount = await query<{ count: string }>(
      "select count(*) from users where organization_id = $1 and role = 'admin'",
      [caller.organization_id]
    );
    if (parseInt(adminCount[0].count) <= 1) {
      return c.json({ error: "Cannot remove the last admin of the church." }, 400);
    }
  }

  await query("delete from users where id = $1 and organization_id = $2", [id, caller.organization_id]);
  return c.json({ ok: true });
});
