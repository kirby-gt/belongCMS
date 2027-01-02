import { Hono } from "hono";
import { z } from "zod";
import crypto from "node:crypto";
import { query } from "../db.js";
import { requireRole, type AuthUser } from "../auth.js";
import { sendEmail, paymentSubmittedAlertEmail } from "../mailer.js";

export const organizationRoutes = new Hono();

// Where the admin-console link in the payment alert points — the web app's
// origin, not the API's (mirrors APP_URL usage in routes/auth.ts).
const APP_URL = process.env.APP_URL || "http://localhost:5173";

organizationRoutes.get("/me", async (c) => {
  const user = c.get("user") as AuthUser;
  const rows = await query(
    `select id, name, slug, plan_status, trial_ends_at, current_period_end,
            payment_reference, payment_submitted_at, subscribed_at, created_at,
            public_intake_token, public_intake_enabled, currency, fiscal_year_start_month
     from organizations where id = $1`,
    [user.organization_id]
  );
  if (!rows[0]) return c.json({ error: "Not found" }, 404);
  return c.json(rows[0]);
});

const subscribeSchema = z.object({
  payment_reference: z.string().min(1),
});

// The same people who see the church's finances.
organizationRoutes.post("/subscribe", requireRole("admin", "treasurer"), async (c) => {
  const user = c.get("user") as AuthUser;
  const body = subscribeSchema.parse(await c.req.json());

  // pending_review grants access while a trial or paid period is still running.
  // Canceling revoked that access, so a canceled org gives up what was left of
  // both here; otherwise any made-up reference would restore it unverified.
  const rows = await query(
    `update organizations
     set plan_status = 'pending_review', payment_reference = $2, payment_submitted_at = now(),
         trial_ends_at = case when plan_status = 'canceled' then least(trial_ends_at, now()) else trial_ends_at end,
         current_period_end = case when plan_status = 'canceled' then null else current_period_end end
     where id = $1
     returning id, name, slug, plan_status, trial_ends_at, payment_reference, payment_submitted_at, subscribed_at`,
    [user.organization_id, body.payment_reference]
  );
  const org = rows[0];

  // Best-effort operator notification — the org sits in `pending_review` (no
  // paid access) until a super-admin verifies this from the /admin console.
  const alertEmail = process.env.PAYMENT_ALERT_EMAIL;
  if (alertEmail && org) {
    try {
      await sendEmail({
        to: alertEmail,
        ...paymentSubmittedAlertEmail({
          organizationName: org.name,
          paymentReference: body.payment_reference,
          submittedByEmail: user.email,
          adminUrl: `${APP_URL}/admin`,
        }),
      });
    } catch (err) {
      console.error(`[organizations] failed to send payment alert to ${alertEmail}:`, err);
    }
  }

  return c.json(org);
});

// --- Public visitor check-in (QR code) settings ---
// Limited to these roles because both stop every QR code the church has already printed.

// Regenerate the intake token; any previously printed QR code / link stops working.
organizationRoutes.post("/intake/rotate", requireRole("admin", "secretary"), async (c) => {
  const user = c.get("user") as AuthUser;
  const rows = await query(
    `update organizations set public_intake_token = $2 where id = $1
     returning public_intake_token, public_intake_enabled`,
    [user.organization_id, crypto.randomBytes(16).toString("hex")]
  );
  return c.json(rows[0]);
});

const intakeToggleSchema = z.object({ enabled: z.boolean() });

organizationRoutes.post("/intake/toggle", requireRole("admin", "secretary"), async (c) => {
  const user = c.get("user") as AuthUser;
  const { enabled } = intakeToggleSchema.parse(await c.req.json());
  const rows = await query(
    `update organizations set public_intake_enabled = $2 where id = $1
     returning public_intake_token, public_intake_enabled`,
    [user.organization_id, enabled]
  );
  return c.json(rows[0]);
});

const settingsSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  currency: z.string().trim().min(3).max(5).toUpperCase().optional(),
  fiscal_year_start_month: z.number().int().min(1).max(12).optional(),
});

organizationRoutes.patch("/settings", requireRole("admin"), async (c) => {
  const user = c.get("user") as AuthUser;
  const parsed = settingsSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Invalid settings" }, 400);
  }
  const fields = Object.keys(parsed.data) as (keyof typeof parsed.data)[];
  if (!fields.length) return c.json({ error: "Nothing to update" }, 400);
  const setClause = fields.map((f, i) => `${f} = $${i + 2}`).join(", ");
  const rows = await query(
    `update organizations set ${setClause} where id = $1
     returning id, name, slug, currency, fiscal_year_start_month`,
    [user.organization_id, ...fields.map((f) => parsed.data[f])]
  );
  return c.json(rows[0]);
});
