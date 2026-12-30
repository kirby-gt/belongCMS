import { TRIAL_DAYS } from "../trial.js";
import { Hono } from "hono";
import bcrypt from "bcryptjs";
import { z } from "zod";
import crypto from "node:crypto";
import { query, withTransaction } from "../db.js";
import { signToken, type UserRole } from "../auth.js";
import { sendEmail, passwordResetEmail, welcomeEmail, signupAlertEmail } from "../mailer.js";
import { clientIp, createRateLimiter } from "../rateLimit.js";

export const authRoutes = new Hono();


// Every new church starts with these ministries so the member form isn't empty.
// Keep in sync with the backfill in db/schema.sql.
const STARTER_MINISTRIES = ["Women's Ministries", "Men's Ministries", "Worship", "Choir", "Youth", "Sunday School"];
const STARTER_CATEGORIES = ["Offering", "Tithes", "Building Fund", "Other Donations", "Alabaster", "Harvest"];
// Where links in emails point — the web app's origin, not the API's.
const APP_URL = process.env.APP_URL || "http://localhost:5173";

const loginLimited = createRateLimiter({ max: 15, windowMs: 15 * 60_000 });
const signupLimited = createRateLimiter({ max: 8, windowMs: 60 * 60_000 });
const resetLimited = createRateLimiter({ max: 6, windowMs: 15 * 60_000 });

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function slugify(name: string) {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "") || "church"
  );
}

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

authRoutes.post("/login", async (c) => {
  if (loginLimited(clientIp(c))) {
    return c.json({ error: "Too many login attempts. Please wait a few minutes and try again." }, 429);
  }
  const parsed = loginSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "Please enter a valid email and password." }, 400);
  }
  const { email, password } = parsed.data;

  const rows = await query<{
    id: string;
    email: string;
    password_hash: string;
    role: UserRole;
    name: string;
    organization_id: string;
    is_superadmin: boolean;
    session_version: number;
  }>(
    "select id, email, password_hash, role, name, organization_id, is_superadmin, session_version from users where lower(email) = $1",
    [email]
  );
  const user = rows[0];
  if (!user) return c.json({ error: "Invalid email or password" }, 401);

  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) return c.json({ error: "Invalid email or password" }, 401);

  const token = signToken({
    id: user.id,
    email: user.email,
    role: user.role,
    organization_id: user.organization_id,
    is_superadmin: user.is_superadmin,
  }, user.session_version);
  return c.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      organization_id: user.organization_id,
      is_superadmin: user.is_superadmin,
    },
  });
});

const signupSchema = z.object({
  organization_name: z.string().trim().min(1).max(160),
  admin_name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8),
});

authRoutes.post("/signup", async (c) => {
  if (signupLimited(clientIp(c))) {
    return c.json({ error: "Too many signups from this network. Please try again later." }, 429);
  }
  const parsed = signupSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Please check the signup form and try again." }, 400);
  }
  const body = parsed.data;

  const existing = await query("select id from users where lower(email) = $1", [body.email]);
  if (existing[0]) return c.json({ error: "An account with that email already exists" }, 409);

  const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
  const baseSlug = slugify(body.organization_name);
  const passwordHash = await bcrypt.hash(body.password, 10);

  const result = await withTransaction(async (client) => {
    let slug = baseSlug;
    let suffix = 1;
    // Resolve slug collisions inside the transaction to avoid a race with a concurrent signup.
    while (true) {
      const clash = await client.query("select 1 from organizations where slug = $1", [slug]);
      if (clash.rows.length === 0) break;
      suffix += 1;
      slug = `${baseSlug}-${suffix}`;
    }

    const orgRows = await client.query(
      `insert into organizations
         (name, slug, plan_status, trial_ends_at, public_intake_token, starter_ministries_seeded, starter_categories_seeded)
       values ($1, $2, 'trialing', $3, $4, true, true)
       returning id`,
      [body.organization_name, slug, trialEndsAt, crypto.randomBytes(16).toString("hex")]
    );
    const organizationId = orgRows.rows[0].id;

    await client.query(
      "insert into ministries (organization_id, name) select $1, unnest($2::text[])",
      [organizationId, STARTER_MINISTRIES]
    );

    for (let i = 0; i < STARTER_CATEGORIES.length; i++) {
      await client.query(
        `insert into contribution_categories (organization_id, name, sort_order)
         values ($1, $2, $3) on conflict (organization_id, name) do nothing`,
        [organizationId, STARTER_CATEGORIES[i], i + 1]
      );
    }

    const userRows = await client.query(
      `insert into users (organization_id, name, email, password_hash, role)
       values ($1, $2, $3, $4, 'admin')
       returning id, name, email, role, organization_id, is_superadmin`,
      [organizationId, body.admin_name, body.email, passwordHash]
    );

    return userRows.rows[0];
  });

  // Best-effort welcome email — never block or fail signup on a send error.
  try {
    await sendEmail({
      to: result.email,
      ...welcomeEmail({
        name: result.name,
        organization: body.organization_name,
        trialEndsAt,
        loginUrl: `${APP_URL}/login`,
      }),
    });
  } catch (err) {
    console.error(`[signup] failed to send welcome email to ${result.email}:`, err);
  }

  // Best-effort operator notification — opt-in via SIGNUP_ALERT_EMAIL.
  const alertEmail = process.env.SIGNUP_ALERT_EMAIL;
  if (alertEmail) {
    try {
      await sendEmail({
        to: alertEmail,
        ...signupAlertEmail({
          organizationName: body.organization_name,
          adminName: result.name,
          adminEmail: result.email,
          trialEndsAt,
        }),
      });
    } catch (err) {
      console.error(`[signup] failed to send signup alert to ${alertEmail}:`, err);
    }
  }

  const token = signToken({
    id: result.id,
    email: result.email,
    role: result.role,
    organization_id: result.organization_id,
    is_superadmin: result.is_superadmin,
  }, 0);
  return c.json({ token, user: result }, 201);
});

const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

authRoutes.post("/forgot-password", async (c) => {
  if (resetLimited(clientIp(c))) {
    return c.json({ error: "Too many password reset requests. Please try again in a few minutes." }, 429);
  }
  const parsed = forgotPasswordSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "Please enter a valid email address." }, 400);
  }
  const { email } = parsed.data;

  const user = await query<{ id: string }>("select id from users where lower(email) = $1", [email]);

  if (user[0]) {
    const rawToken = crypto.randomBytes(32).toString("hex");
    const hashed = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await query(
      "insert into password_resets (user_id, token, expires_at) values ($1, $2, $3)",
      [user[0].id, hashed, expiresAt]
    );

    const resetUrl = `${APP_URL}/reset-password?token=${rawToken}`;
    try {
      await sendEmail({ to: email, ...passwordResetEmail(resetUrl) });
    } catch (err) {
      console.error(`[forgot-password] failed to send reset email to ${email}:`, err);
    }
  }

  return c.json({ ok: true });
});

const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8),
});

authRoutes.post("/reset-password", async (c) => {
  const parsed = resetPasswordSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Invalid request" }, 400);
  }
  const { token, password } = parsed.data;
  const hashed = hashToken(token);

  const resetRows = await query<{ user_id: string; id: string }>(
    "select id, user_id from password_resets where token = $1 and used = false and expires_at > now()",
    [hashed]
  );

  const reset = resetRows[0];
  if (!reset) {
    return c.json({ error: "Invalid or expired reset token" }, 400);
  }

  const passwordHash = await bcrypt.hash(password, 10);

  await withTransaction(async (client) => {
    // Also signs the user out everywhere, in case the old password was stolen.
    await client.query(
      "update users set password_hash = $1, session_version = session_version + 1 where id = $2",
      [passwordHash, reset.user_id]
    );
    await client.query("update password_resets set used = true where id = $1", [reset.id]);
  });

  return c.json({ ok: true });
});

// Preview an invite before the user sets their password.
authRoutes.get("/invites/:token", async (c) => {
  const hashed = hashToken(c.req.param("token"));
  const rows = await query<{
    name: string;
    email: string;
    role: string;
    organization_name: string;
    expires_at: string;
  }>(
    `select ti.name, ti.email, ti.role, o.name as organization_name, ti.expires_at
     from team_invites ti
     join organizations o on o.id = ti.organization_id
     where ti.token_hash = $1 and ti.accepted_at is null and ti.expires_at > now()`,
    [hashed]
  );
  if (!rows[0]) {
    return c.json({ error: "This invitation link is invalid or has expired." }, 404);
  }
  return c.json(rows[0]);
});

const acceptInviteSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8),
});

authRoutes.post("/accept-invite", async (c) => {
  if (loginLimited(clientIp(c))) {
    return c.json({ error: "Too many attempts. Please wait a few minutes and try again." }, 429);
  }
  const parsed = acceptInviteSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Password must be at least 8 characters." }, 400);
  }
  const { token, password } = parsed.data;
  const hashed = hashToken(token);
  const passwordHash = await bcrypt.hash(password, 10);

  const result = await withTransaction(async (client) => {
    const inviteRows = await client.query<{
      id: string;
      organization_id: string;
      name: string;
      email: string;
      role: UserRole;
    }>(
      `select id, organization_id, name, email, role
       from team_invites
       where token_hash = $1 and accepted_at is null and expires_at > now()
       for update`,
      [hashed]
    );
    const invite = inviteRows.rows[0];
    if (!invite) return { error: "This invitation link is invalid or has expired.", code: 400 as const };

    const existing = await client.query("select id from users where lower(email) = $1", [invite.email.toLowerCase()]);
    if (existing.rows[0]) {
      return { error: "An account with that email already exists.", code: 409 as const };
    }

    const userRows = await client.query<{
      id: string;
      name: string;
      email: string;
      role: UserRole;
      organization_id: string;
      is_superadmin: boolean;
    }>(
      `insert into users (organization_id, name, email, password_hash, role)
       values ($1, $2, $3, $4, $5)
       returning id, name, email, role, organization_id, is_superadmin`,
      [invite.organization_id, invite.name, invite.email.toLowerCase(), passwordHash, invite.role]
    );

    await client.query("update team_invites set accepted_at = now() where id = $1", [invite.id]);
    return { user: userRows.rows[0] };
  });

  if ("error" in result) {
    return c.json({ error: result.error }, result.code);
  }

  const jwtToken = signToken({
    id: result.user.id,
    email: result.user.email,
    role: result.user.role,
    organization_id: result.user.organization_id,
    is_superadmin: result.user.is_superadmin,
  }, 0);

  return c.json({ token: jwtToken, user: result.user }, 201);
});
