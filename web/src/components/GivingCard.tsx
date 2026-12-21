import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { formatCurrency } from "../format";

// Dashboard giving summary. Render it only for admin and treasurer: the API
// refuses /giving/* to every other role, so this card is not the access control.

interface GivingSummary {
  total: number;
  count: number;
  by_category: { category_id: string; name: string; total: number; count: number }[];
  goals: { id: string; name: string; goal_amount: number; raised: number }[];
}

function localISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Whole calendar months in the browser's time zone, so "this month" matches the
// church's own calendar rather than the server's.
function monthRanges(now: Date) {
  const y = now.getFullYear();
  const m = now.getMonth();
  return {
    thisMonth: { start: localISO(new Date(y, m, 1)), end: localISO(new Date(y, m + 1, 0)) },
    lastMonth: { start: localISO(new Date(y, m - 1, 1)), end: localISO(new Date(y, m, 0)) },
    thisLabel: new Date(y, m, 1).toLocaleDateString(undefined, { month: "long" }),
    lastLabel: new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long" }),
  };
}

export default function GivingCard() {
  const { organization } = useAuth();
  const currency = organization?.currency || "GYD";
  const [ranges] = useState(() => monthRanges(new Date()));
  const [current, setCurrent] = useState<GivingSummary | null>(null);
  const [previousTotal, setPreviousTotal] = useState<number | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getGivingSummary(ranges.thisMonth), api.getGivingSummary(ranges.lastMonth)])
      .then(([thisMonth, lastMonth]: [GivingSummary, GivingSummary]) => {
        if (cancelled) return;
        setCurrent(thisMonth);
        setPreviousTotal(lastMonth.total);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || "Could not load giving");
      });
    return () => {
      cancelled = true;
    };
  }, [ranges]);

  const topCategories = (current?.by_category ?? [])
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, 4);
  const goals = (current?.goals ?? []).slice(0, 3);

  return (
    <div className="chart-card">
      <div className="chart-card-header">
        <div>
          <h2>Giving</h2>
          <p className="chart-card-subtitle">{ranges.thisLabel}, voided entries excluded</p>
        </div>
        <Link to="/giving" className="chart-card-link">
          Open Giving
        </Link>
      </div>

      {error ? (
        <p className="error">{error}</p>
      ) : !current ? (
        <p className="chart-empty">Loading…</p>
      ) : (
        <>
          <p className="giving-card-total">{formatCurrency(current.total, currency)}</p>
          <p className="giving-card-meta">
            {current.count} contribution{current.count === 1 ? "" : "s"} · {ranges.lastLabel}:{" "}
            {formatCurrency(previousTotal ?? 0, currency)}
          </p>

          {topCategories.length === 0 ? (
            <p className="chart-empty">
              No giving recorded in {ranges.thisLabel} yet. <Link to="/giving">Record giving</Link>
            </p>
          ) : (
            <ul className="birthday-list">
              {topCategories.map((c) => (
                <li key={c.category_id} className="birthday-row">
                  <span>{c.name}</span>
                  <strong>{formatCurrency(c.total, currency)}</strong>
                </li>
              ))}
            </ul>
          )}

          {goals.map((g) => {
            const pct = Math.min(100, Math.round((g.raised / g.goal_amount) * 100));
            return (
              <div key={g.id} className="goal-bar-item">
                <div className="giving-goal-label">
                  <span>{g.name} goal</span>
                  <span>
                    {formatCurrency(g.raised, currency)} of {formatCurrency(g.goal_amount, currency)} ({pct}%)
                  </span>
                </div>
                <div className="goal-track">
                  <div className="goal-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
}
