import type { Context, Next } from "hono";
import jwt from "jsonwebtoken";
import { query } from "./db.js";

// Refuse to start with a missing, short, or known-placeholder secret: anyone who
// knows the signing key can forge a token for any user in any church.
const JWT_SECRET = process.env.JWT_SECRET ?? "";
if (JWT_SECRET.length < 32 || JWT_SECRET === "change-this-secret-in-production") {
  throw new Error(
    "JWT_SECRET must be set to a random value of at least 32 characters (e.g. `openssl rand -hex 32`)."
  );
}

export type UserRole = "admin" | "secretary" | "treasurer" | "staff" | "leader";

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  organization_id: string;
  is_superadmin?: boolean;
}

declare module "hono" {
  interface ContextVariableMap {
    user: AuthUser;
  }
}

export function signToken(user: AuthUser, sessionVersion: number) {
  return jwt.sign({ ...user, session_version: sessionVersion }, JWT_SECRET, { expiresIn: "7d" });
}

export async function requireAuth(c: Context, next: Next) {
  const header = c.req.header("Authorization");
  if (!header?.startsWith("Bearer ")) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  let claims: AuthUser & { session_version?: number };
  try {
    claims = jwt.verify(header.slice(7), JWT_SECRET, { algorithms: ["HS256"] }) as typeof claims;
  } catch {
    return c.json({ error: "Invalid or expired token" }, 401);
  }

  // A token stays valid for 7 days, so it only proves who signed in. Read the user
  // again for what they may do now: a removed user has no row, and a role change or
  // password reset moves session_version on. Kept outside the try above so that a
  // database failure is a 500, not a 401 that would sign everyone out.
  const rows = await query<AuthUser & { session_version: number }>(
    "select id, email, role, organization_id, is_superadmin, session_version from users where id = $1",
    [claims.id]
  );
  // Tokens issued before session_version existed count as version 0.
  if (!rows[0] || rows[0].session_version !== (claims.session_version ?? 0)) {
    return c.json({ error: "Your session has ended. Please sign in again." }, 401);
  }
  const { session_version: _, ...user } = rows[0];
  c.set("user", user);
  await next();
}

// Monthly subscription cycle: an org keeps access until current_period_end plus
// this much grace; the renewal reminder starts this long before it. Mirrored in
// the web (SubscriptionGate / ProtectedRoute) — keep the two in sync.
export const RENEWAL_GRACE_DAYS = 5;
export const RENEWAL_REMINDER_DAYS = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface OrgAccess {
  plan_status: string;
  trial_ends_at: string;
  current_period_end: string | null;
}

// Single source of truth for "can this org use the app right now".
export function orgHasAccess(org: OrgAccess | undefined, now = Date.now()): boolean {
  if (!org) return false;
  const trialUnexpired =
    (org.plan_status === "trialing" || org.plan_status === "pending_review") &&
    new Date(org.trial_ends_at).getTime() > now;
  if (trialUnexpired) return true;
  return (
    (org.plan_status === "active" || org.plan_status === "pending_review") &&
    org.current_period_end != null &&
    now <= new Date(org.current_period_end).getTime() + RENEWAL_GRACE_DAYS * DAY_MS
  );
}

export async function requireActiveOrg(c: Context, next: Next) {
  const user = c.get("user") as AuthUser;
  const rows = await query<OrgAccess>(
    "select plan_status, trial_ends_at, current_period_end from organizations where id = $1",
    [user.organization_id]
  );
  const org = rows[0];
  if (!orgHasAccess(org)) {
    return c.json(
      {
        error: "subscription_required",
        plan_status: org?.plan_status,
        trial_ends_at: org?.trial_ends_at,
        current_period_end: org?.current_period_end ?? null,
      },
      402
    );
  }
  await next();
}

export function requireRole(...roles: AuthUser["role"][]) {
  return async (c: Context, next: Next) => {
    const user = c.get("user") as AuthUser;
    if (!roles.includes(user.role)) {
      return c.json({ error: "Forbidden" }, 403);
    }
    await next();
  };
}

// Platform-operator gate for the /admin tier. Re-checks the flag against the DB
// rather than trusting the (up to 7-day-old) JWT claim, so revoking a
// super-admin takes effect immediately. Run after requireAuth.
export async function requireSuperAdmin(c: Context, next: Next) {
  const user = c.get("user") as AuthUser;
  const rows = await query<{ is_superadmin: boolean }>(
    "select is_superadmin from users where id = $1",
    [user.id]
  );
  if (!rows[0]?.is_superadmin) {
    return c.json({ error: "Forbidden" }, 403);
  }
  await next();
}
