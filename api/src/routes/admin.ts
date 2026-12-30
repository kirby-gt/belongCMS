import { Hono, type Context } from "hono";
import { z } from "zod";
import { query } from "../db.js";
import {
  NEXT_PERIOD_START,
  SubscriptionError,
  activateOrganization,
  cancelOrganization,
  extendTrial,
} from "../subscriptions.js";

// Platform-operator tier. Mounted behind requireAuth + requireSuperAdmin in
// index.ts. Unlike every other route module, these queries are intentionally
// NOT scoped to the caller's organization_id — a super-admin sees every org.
export const adminRoutes = new Hono();

const ORG_SELECT = `
  o.id, o.name, o.slug, o.plan_status, o.trial_ends_at, o.current_period_end,
  o.payment_reference, o.payment_submitted_at, o.subscribed_at, o.created_at,
  (select count(*)::int from members m where m.organization_id = o.id) as member_count,
  (select count(*)::int from users u where u.organization_id = o.id) as user_count
`;

// GET /admin/organizations?status=pending_review|trialing|active|canceled
adminRoutes.get("/organizations", async (c) => {
  const status = c.req.query("status");
  const params: any[] = [];
  let where = "";
  if (status) {
    params.push(status);
    where = `where o.plan_status = $1`;
  }

  const rows = await query(
    `select ${ORG_SELECT}
     from organizations o
     ${where}
     order by
       case o.plan_status
         when 'pending_review' then 0
         when 'trialing' then 1
         when 'active' then 2
         else 3
       end,
       o.created_at desc`,
    params
  );

  const counts = await query<{ plan_status: string; count: number }>(
    "select plan_status, count(*)::int as count from organizations group by plan_status"
  );

  return c.json({
    data: rows,
    counts: Object.fromEntries(counts.map((r) => [r.plan_status, r.count])),
  });
});

async function updatedOrg(id: string) {
  const rows = await query(
    `select ${ORG_SELECT} from organizations o where o.id = $1`,
    [id]
  );
  return rows[0] ?? null;
}

// Maps a SubscriptionError to its status; anything else is a real failure.
function subscriptionFailure(c: Context, err: unknown) {
  if (err instanceof SubscriptionError) return c.json({ error: err.message }, err.status);
  throw err;
}

adminRoutes.use("/organizations/:id/*", async (c, next) => {
  if (!z.string().uuid().safeParse(c.req.param("id")).success) {
    return c.json({ error: "Organization not found" }, 404);
  }
  await next();
});

// GET /admin/organizations/:id/subscription — what the Manage dialog needs: the
// org, the next 12 billable months (computed here so the dates shown are exactly
// the ones activation will write), and the billing history.
adminRoutes.get("/organizations/:id/subscription", async (c) => {
  const id = c.req.param("id");
  const org = await updatedOrg(id);
  if (!org) return c.json({ error: "Organization not found" }, 404);

  const [periods, events] = await Promise.all([
    query(
      `select n as months,
              ${NEXT_PERIOD_START} + make_interval(months => n - 1) as period_start,
              ${NEXT_PERIOD_START} + make_interval(months => n) as period_end
       from organizations o, generate_series(1, 12) n
       where o.id = $1 order by n`,
      [id]
    ),
    query(
      `select id, event_type, months, days, period_start, period_end, amount::float8 as amount,
              reference, note, actor_email, created_at
       from subscription_events where organization_id = $1
       order by created_at desc`,
      [id]
    ),
  ]);
  return c.json({ organization: org, periods, events });
});

const note = z.string().trim().max(500).nullish();

const activateSchema = z.object({
  months: z.number().int().min(1).max(24).default(1),
  expected_period_end: z.string().datetime().nullable().optional(),
  amount: z.number().min(0).max(99_999_999).nullish(),
  reference: z.string().trim().max(200).nullish(),
  note,
});

// POST /admin/organizations/:id/activate — verify a payment: mark active and
// extend the paid-through date by `months` (see activateOrganization).
adminRoutes.post("/organizations/:id/activate", async (c) => {
  const id = c.req.param("id");
  // Body is optional; treat a missing/empty body as { months: 1 }.
  const parsed = activateSchema.safeParse((await c.req.json().catch(() => null)) ?? {});
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return c.json(
      { error: field === "months" ? "months must be a whole number between 1 and 24" : `Invalid ${String(field ?? "request")}` },
      400
    );
  }
  const { expected_period_end, ...payment } = parsed.data;
  try {
    await activateOrganization(id, { ...payment, expectedPeriodEnd: expected_period_end, actor: c.get("user") });
  } catch (err) {
    return subscriptionFailure(c, err);
  }
  return c.json(await updatedOrg(id));
});

const extendSchema = z.object({ days: z.number().int().min(1).max(90), note });

// POST /admin/organizations/:id/extend-trial { days, note? } — push trial_ends_at
// out from whichever is later: the current end date or now.
adminRoutes.post("/organizations/:id/extend-trial", async (c) => {
  const id = c.req.param("id");
  const parsed = extendSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "days must be a whole number between 1 and 90" }, 400);
  try {
    await extendTrial(id, { ...parsed.data, actor: c.get("user") });
  } catch (err) {
    return subscriptionFailure(c, err);
  }
  return c.json(await updatedOrg(id));
});

// POST /admin/organizations/:id/cancel { note? } — stop access at the next gate check.
adminRoutes.post("/organizations/:id/cancel", async (c) => {
  const id = c.req.param("id");
  const parsed = z.object({ note }).safeParse((await c.req.json().catch(() => null)) ?? {});
  if (!parsed.success) return c.json({ error: "Invalid note" }, 400);
  try {
    await cancelOrganization(id, { note: parsed.data.note, actor: c.get("user") });
  } catch (err) {
    return subscriptionFailure(c, err);
  }
  return c.json(await updatedOrg(id));
});
