import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import type { AdminOrg } from "../pages/Admin";

const MONTHLY_PRICE = 5000; // GYD, as quoted on the Billing page
const DAY_MS = 24 * 60 * 60 * 1000;

interface Period {
  months: number;
  period_start: string;
  period_end: string;
}

interface SubscriptionEvent {
  id: string;
  event_type: "payment" | "trial_extension" | "cancellation";
  months: number | null;
  days: number | null;
  period_start: string | null;
  period_end: string | null;
  amount: number | null;
  reference: string | null;
  note: string | null;
  actor_email: string | null;
  created_at: string;
}

function fmt(value: string | number) {
  return new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function describe(e: SubscriptionEvent) {
  if (e.event_type === "payment") return `Payment, ${plural(e.months ?? 0, "month")}`;
  if (e.event_type === "trial_extension") return `Trial extended ${plural(e.days ?? 0, "day")}`;
  return "Subscription canceled";
}

export default function ManageSubscription({
  orgId,
  onChanged,
  onClose,
}: {
  orgId: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [org, setOrg] = useState<AdminOrg | null>(null);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [events, setEvents] = useState<SubscriptionEvent[]>([]);
  const [months, setMonths] = useState(0);
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [days, setDays] = useState("14");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Shown in the dialog: a toast would sit underneath the modal layer.
  const [success, setSuccess] = useState("");

  const load = useCallback(async () => {
    const res = await api.getOrgSubscription(orgId);
    setOrg(res.organization);
    setPeriods(res.periods);
    setEvents(res.events);
    setMonths(0);
    setAmount("");
    setNote("");
    // Only a pending reference belongs to the payment being recorded now; on an
    // active church it is left over from the last one.
    setReference(res.organization.plan_status === "pending_review" ? res.organization.payment_reference || "" : "");
  }, [orgId]);

  useEffect(() => {
    dialogRef.current?.showModal();
    load().catch((err) => setError(err.message || "Failed to load this church"));
  }, [load]);

  function selectMonths(n: number) {
    setMonths(n);
    setAmount(n ? String(n * MONTHLY_PRICE) : "");
  }

  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      await action();
      setSuccess(message);
      dialogRef.current?.scrollTo(0, 0);
      onChanged();
      await load();
    } catch (err: any) {
      setError(err.message || "Action failed");
      dialogRef.current?.scrollTo(0, 0);
    } finally {
      setBusy(false);
    }
  }

  function activate(e: FormEvent) {
    e.preventDefault();
    if (!org || !months) return;
    run(
      () =>
        api.activateOrg(org.id, {
          months,
          expected_period_end: org.current_period_end,
          amount: amount.trim() ? Number(amount) : null,
          reference,
          note,
        }),
      `${org.name} is active until ${fmt(periods[months - 1].period_end)}`
    );
  }

  function extend(e: FormEvent) {
    e.preventDefault();
    if (!org) return;
    run(() => api.extendOrgTrial(org.id, { days: Number(days), note }), `${org.name}'s trial was extended`);
  }

  function cancel() {
    if (!org || !window.confirm(`Cancel ${org.name}? They'll lose access at the next page load.`)) return;
    run(() => api.cancelOrg(org.id, note), `${org.name} was canceled`);
  }

  const now = Date.now();
  const paidUntil = org?.current_period_end ? new Date(org.current_period_end).getTime() : 0;
  const isPaid = !!org && org.plan_status !== "canceled" && paidUntil > now;
  const trialEnds = org ? new Date(org.trial_ends_at).getTime() : 0;
  const daysValid = /^\d+$/.test(days) && Number(days) >= 1 && Number(days) <= 90;

  return (
    <dialog ref={dialogRef} className="manage-dialog" aria-labelledby="manage-title" onClose={onClose}>
      <div className="page-header">
        <h2 id="manage-title">{org?.name ?? "Loading…"}</h2>
        <button type="button" className="link-btn" onClick={() => dialogRef.current?.close()}>
          Close
        </button>
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {success && (
        <p className="manage-success" role="status">
          {success}
        </p>
      )}

      {org && (
        <>
          <p className="manage-status">
            {org.plan_status === "canceled"
              ? "Canceled."
              : isPaid
                ? `Paid through ${fmt(paidUntil)}.`
                : paidUntil
                  ? `Paid period ended ${fmt(paidUntil)}.`
                  : `Trial ${trialEnds > now ? "ends" : "ended"} ${fmt(trialEnds)}.`}
            {org.plan_status === "pending_review" && org.payment_reference && (
              <>
                {" "}
                Payment waiting for review, reference <strong>{org.payment_reference}</strong>.
              </>
            )}
          </p>

          <form onSubmit={activate}>
            <h3>Record a payment</h3>
            <fieldset className="month-grid" disabled={busy}>
              <legend>
                Tick the months this payment covers. Months run in order, so earlier ones are ticked too.
                {!isPaid && org.plan_status !== "canceled" && trialEnds > now && " The first starts when the trial ends."}
              </legend>
              {periods.map((p) => (
                <label key={p.months} className={p.months <= months ? "selected" : ""}>
                  <input
                    type="checkbox"
                    checked={p.months <= months}
                    onChange={(e) => selectMonths(e.target.checked ? p.months : p.months - 1)}
                  />
                  <span>
                    {fmt(p.period_start)}
                    <small>to {fmt(p.period_end)}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="form-row">
              <div>
                <label htmlFor="manage-amount">Amount received (GYD)</label>
                <input
                  id="manage-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="manage-reference">MMG reference</label>
                <input
                  id="manage-reference"
                  maxLength={200}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </div>
            </div>
            <button type="submit" className="btn-primary" disabled={busy || !months}>
              {months
                ? `Activate ${plural(months, "month")}, until ${fmt(periods[months - 1].period_end)}`
                : "Tick at least one month"}
            </button>
          </form>

          <form onSubmit={extend}>
            <h3>Extend trial</h3>
            {isPaid ? (
              <p className="manage-status">Not available while the church is in a paid period.</p>
            ) : (
              <div className="trial-row">
                <div>
                  <label htmlFor="manage-days">Days (1 to 90)</label>
                  <input
                    id="manage-days"
                    type="number"
                    min="1"
                    max="90"
                    required
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn-secondary" disabled={busy || !daysValid}>
                  {daysValid
                    ? `Extend to ${fmt(Math.max(trialEnds, now) + Number(days) * DAY_MS)}`
                    : "Extend trial"}
                </button>
              </div>
            )}
          </form>

          <h3>Note</h3>
          <label htmlFor="manage-note">Optional, saved with whichever action you take</label>
          <input id="manage-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />

          <h3>History</h3>
          {events.length === 0 ? (
            <p className="manage-status">Nothing recorded yet. Payments verified before this feature aren't listed.</p>
          ) : (
            <ul className="manage-history">
              {events.map((e) => (
                <li key={e.id}>
                  <strong>{describe(e)}</strong>
                  {e.period_start && e.period_end && ` · ${fmt(e.period_start)} to ${fmt(e.period_end)}`}
                  {e.amount != null && ` · GYD ${e.amount.toLocaleString()}`}
                  {e.reference && ` · Ref ${e.reference}`}
                  {e.note && <div>{e.note}</div>}
                  <small>
                    {fmt(e.created_at)} by {e.actor_email ?? "command line"}
                  </small>
                </li>
              ))}
            </ul>
          )}

          {org.plan_status !== "canceled" && (
            <button type="button" className="link-btn manage-cancel" disabled={busy} onClick={cancel}>
              Cancel this subscription
            </button>
          )}
        </>
      )}
    </dialog>
  );
}
