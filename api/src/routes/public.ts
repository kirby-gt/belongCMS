import { Hono } from "hono";
import { z } from "zod";
import { query } from "../db.js";
import { orgHasAccess } from "../auth.js";
import { clientIp, createRateLimiter } from "../rateLimit.js";

// Unauthenticated visitor self-check-in. Reached by scanning an organization's
// QR code, which encodes /welcome/:token on the web app; the web app then calls
// these endpoints with that token. No JWT is involved.
export const publicRoutes = new Hono();

const rateLimited = createRateLimiter({ max: 6, windowMs: 60_000 });

// Resolve a token to an organization, but only if intake is enabled AND the org's
// subscription is live (reusing orgHasAccess so trial/pending_review/grace match the app).
async function orgForToken(token: string) {
  const rows = await query<{
    id: string;
    name: string;
    plan_status: string;
    trial_ends_at: string;
    current_period_end: string | null;
    public_intake_enabled: boolean;
  }>(
    `select id, name, plan_status, trial_ends_at, current_period_end, public_intake_enabled
     from organizations where public_intake_token = $1`,
    [token]
  );
  const org = rows[0];
  if (!org || !org.public_intake_enabled) return null;
  if (!orgHasAccess(org)) return null;
  return org;
}

// GET /public/checkin/:token — just enough for the form to greet the visitor.
publicRoutes.get("/checkin/:token", async (c) => {
  const org = await orgForToken(c.req.param("token"));
  if (!org) return c.json({ error: "This check-in link is not active." }, 404);
  return c.json({ organization_name: org.name });
});

const checkinSchema = z.object({
  full_name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().max(200).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  first_time: z.boolean().optional().nullable(),
  prayer_request: z.string().trim().max(2000).optional().nullable(),
  // Honeypot: a hidden field real users never see or fill. Accept any value here
  // so the request still parses — it's handled (silently) after parsing.
  company: z.string().max(200).optional(),
});

// POST /public/checkin/:token — record a visitor. checked_in_at is set by the DB.
publicRoutes.post("/checkin/:token", async (c) => {
  if (rateLimited(clientIp(c))) {
    return c.json({ error: "Too many submissions. Please try again in a minute." }, 429);
  }

  const org = await orgForToken(c.req.param("token"));
  if (!org) return c.json({ error: "This check-in link is not active." }, 404);

  let body: z.infer<typeof checkinSchema>;
  try {
    body = checkinSchema.parse(await c.req.json());
  } catch {
    return c.json({ error: "Please check the form and try again." }, 400);
  }

  // Honeypot tripped — act successful, store nothing.
  if (body.company) return c.json({ ok: true });

  await query(
    `insert into visitor_checkins
       (organization_id, full_name, phone, email, address, first_time, prayer_request)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      org.id,
      body.full_name,
      body.phone || null,
      body.email || null,
      body.address || null,
      body.first_time ?? null,
      body.prayer_request || null,
    ]
  );

  return c.json({ ok: true });
});
