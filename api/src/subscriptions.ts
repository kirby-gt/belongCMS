import { withTransaction } from "./db.js";

// Every change to an org's subscription goes through here (the /admin routes and
// the verify-subscription CLI), so the org row and its subscription_events
// history row are always written together.

export interface Actor {
  id: string;
  email: string;
}

// Where the next paid month starts, for a query over `organizations o`. Whichever
// is latest: the end of the paid period (paying early loses no days), the end of a
// running trial (nor does paying during the trial), or now (a lapsed church).
export const NEXT_PERIOD_START = `greatest(
  o.current_period_end,
  case when o.plan_status in ('trialing', 'pending_review') then o.trial_ends_at end,
  now()
)`;

export class SubscriptionError extends Error {
  constructor(
    message: string,
    public status: 404 | 409
  ) {
    super(message);
  }
}

interface OrgState {
  name: string;
  plan_status: string;
  trial_ends_at: Date;
  current_period_end: Date | null;
}

// Runs fn with the org row locked, so two operators can't both act on the same state.
function withLockedOrg<T>(
  orgId: string,
  fn: (client: Parameters<Parameters<typeof withTransaction>[0]>[0], org: OrgState) => Promise<T>
) {
  return withTransaction(async (client) => {
    const { rows } = await client.query<OrgState>(
      "select name, plan_status, trial_ends_at, current_period_end from organizations where id = $1 for update",
      [orgId]
    );
    if (!rows[0]) throw new SubscriptionError("Organization not found", 404);
    return fn(client, rows[0]);
  });
}

export function activateOrganization(
  orgId: string,
  opts: {
    months: number;
    // The paid-through date the operator was looking at. If it has moved since
    // (double submit, second operator), refuse instead of stacking more months.
    expectedPeriodEnd?: string | null;
    amount?: number | null;
    reference?: string | null;
    note?: string | null;
    actor?: Actor;
  }
) {
  return withLockedOrg(orgId, async (client, org) => {
    if (opts.expectedPeriodEnd !== undefined) {
      const expected = opts.expectedPeriodEnd ? new Date(opts.expectedPeriodEnd).getTime() : null;
      if (expected !== (org.current_period_end?.getTime() ?? null)) {
        throw new SubscriptionError(
          "This church's paid-through date has changed since you opened it. Check the history before recording another payment.",
          409
        );
      }
    }

    const { rows } = await client.query<{ current_period_end: Date }>(
      `with event as (
         insert into subscription_events
           (organization_id, event_type, months, period_start, period_end, amount, reference, note, actor_id, actor_email)
         select o.id, 'payment', $2::int, ${NEXT_PERIOD_START},
                ${NEXT_PERIOD_START} + make_interval(months => $2::int),
                $3, $4, $5, $6, $7
         from organizations o where o.id = $1
         returning period_end
       )
       update organizations
       set plan_status = 'active',
           subscribed_at = coalesce(subscribed_at, now()),
           current_period_end = (select period_end from event)
       where id = $1
       returning current_period_end`,
      [
        orgId,
        opts.months,
        opts.amount ?? null,
        opts.reference || null,
        opts.note || null,
        opts.actor?.id ?? null,
        opts.actor?.email ?? null,
      ]
    );
    return { name: org.name, current_period_end: rows[0].current_period_end };
  });
}

export function extendTrial(orgId: string, opts: { days: number; note?: string | null; actor: Actor }) {
  return withLockedOrg(orgId, async (client, org) => {
    // 'trialing' ignores current_period_end, so extending a paid church's trial
    // would silently take away the months it has paid for.
    if (org.plan_status !== "canceled" && org.current_period_end && org.current_period_end.getTime() > Date.now()) {
      throw new SubscriptionError("This church is in a paid period, so its trial can't be extended.", 409);
    }
    // A church waiting on payment review stays in that queue; its trial date still
    // grants access while it waits.
    await client.query(
      `with event as (
         insert into subscription_events
           (organization_id, event_type, days, period_start, period_end, note, actor_id, actor_email)
         select id, 'trial_extension', $2::int, greatest(trial_ends_at, now()),
                greatest(trial_ends_at, now()) + make_interval(days => $2::int), $3, $4, $5
         from organizations where id = $1
         returning period_end
       )
       update organizations
       set trial_ends_at = (select period_end from event),
           plan_status = case when plan_status = 'pending_review' then plan_status else 'trialing' end
       where id = $1`,
      [orgId, opts.days, opts.note || null, opts.actor.id, opts.actor.email]
    );
  });
}

export function cancelOrganization(orgId: string, opts: { note?: string | null; actor: Actor }) {
  return withLockedOrg(orgId, async (client) => {
    await client.query("update organizations set plan_status = 'canceled' where id = $1", [orgId]);
    await client.query(
      `insert into subscription_events (organization_id, event_type, note, actor_id, actor_email)
       values ($1, 'cancellation', $2, $3, $4)`,
      [orgId, opts.note || null, opts.actor.id, opts.actor.email]
    );
  });
}
