import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { formatCurrency, formatDateOnly, todayISO } from "../format";
import { thisMonthRange } from "../dateRange";
import DateRangePicker from "../components/DateRangePicker";
import StatCard from "../components/charts/StatCard";
import { useToast } from "../components/Toast";
import { downloadCsv } from "../reportCsv";

interface Category {
  id: string;
  name: string;
  is_active: boolean;
  requires_member: boolean;
  sort_order: number;
  goal_amount: string | null;
  contribution_count: number;
  total_amount: string;
}

interface Contribution {
  id: string;
  member_id: string | null;
  member_name: string | null;
  donor_name: string | null;
  category_id: string;
  category_name: string;
  amount: string;
  received_on: string;
  method: string;
  reference: string | null;
  note: string | null;
  recorded_by_name: string | null;
  voided_at: string | null;
  voided_by_name: string | null;
  void_reason: string | null;
}

interface BatchLine {
  key: number;
  donor_name?: string;
  member_id: string;
  category_id: string;
  amount: string;
  method: "cash" | "cheque" | "mmg" | "bank_transfer";
  reference: string;
  note: string;
}

const METHOD_LABEL: Record<string, string> = {
  cash: "Cash",
  cheque: "Cheque",
  mmg: "MMG",
  bank_transfer: "Bank transfer",
};

let lineSeq = 1;

export default function Giving() {
  const { organization } = useAuth();
  const { notify } = useToast();
  const currency = organization?.currency || "GYD";

  const [params] = useSearchParams();
  const [tab, setTab] = useState<"entry" | "history" | "summary" | "categories">(params.has("date") ? "history" : "entry");
  const [categories, setCategories] = useState<Category[]>([]);
  const [members, setMembers] = useState<{ id: string; full_name: string }[]>([]);
  const [services, setServices] = useState<{ id: string; service_date: string; service_type: string; name: string | null }[]>([]);
  const [error, setError] = useState("");

  // Quick entry batch state
  const [batchDate, setBatchDate] = useState(todayISO());
  const [batchServiceId, setBatchServiceId] = useState("");
  const [lines, setLines] = useState<BatchLine[]>([
    { key: lineSeq++, member_id: "", category_id: "", amount: "", method: "cash", reference: "", note: "" },
  ]);
  const [savingBatch, setSavingBatch] = useState(false);

  // History state
  const [history, setHistory] = useState<Contribution[]>([]);
  const [includeVoided, setIncludeVoided] = useState(false);
  const [filterCat, setFilterCat] = useState(params.get("category") || "");
  const [filterDay, setFilterDay] = useState(params.get("date") || "");

  // Summary state
  const [range, setRange] = useState(() => thisMonthRange());
  const [summary, setSummary] = useState<any>(null);

  // Categories form
  const [newCatName, setNewCatName] = useState("");
  const [newCatGoal, setNewCatGoal] = useState("");

  const activeCategories = useMemo(() => categories.filter((c) => c.is_active), [categories]);

  const loadMeta = useCallback(() => {
    Promise.all([
      api.getGivingCategories(),
      api.getGivers(),
      api.getServices(),
    ])
      .then(([cats, memRes, svcs]) => {
        setCategories(cats);
        setMembers(memRes);
        setServices(svcs || []);
        if (cats.length > 0) {
          setLines((prev) =>
            prev.map((l) => (l.category_id ? l : { ...l, category_id: cats.find((c: Category) => c.is_active)?.id || cats[0].id }))
          );
        }
      })
      .catch((err) => setError(err?.message || "Failed to load giving data"));
  }, []);

  const loadHistory = useCallback(() => {
    const params: Record<string, string> = {};
    if (includeVoided) params.include_voided = "true";
    if (filterDay) params.start = params.end = filterDay;
    if (filterCat) params.category_id = filterCat;
    api
      .getContributions(params)
      .then(setHistory)
      .catch((err) => setError(err?.message || "Failed to load contributions"));
  }, [includeVoided, filterCat, filterDay]);

  const loadSummary = useCallback(() => {
    api
      .getGivingSummary({ start: range.start, end: range.end })
      .then(setSummary)
      .catch((err) => setError(err?.message || "Failed to load summary"));
  }, [range.start, range.end]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    if (tab === "history") loadHistory();
    if (tab === "summary") loadSummary();
  }, [tab, loadHistory, loadSummary]);

  function addLine() {
    const defaultCat = activeCategories[0]?.id || "";
    setLines((prev) => [
      ...prev,
      { key: lineSeq++, member_id: "", category_id: defaultCat, amount: "", method: "cash", reference: "", note: "" },
    ]);
  }

  function updateLine(key: number, patch: Partial<BatchLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  function removeLine(key: number) {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((l) => l.key !== key)));
  }

  const batchTotals = useMemo(() => {
    const byCat = new Map<string, number>();
    let grand = 0;
    for (const l of lines) {
      const amt = parseFloat(l.amount);
      if (!Number.isFinite(amt) || amt <= 0) continue;
      grand += amt;
      const catName = categories.find((c) => c.id === l.category_id)?.name || "Other";
      byCat.set(catName, (byCat.get(catName) ?? 0) + amt);
    }
    return { grand, byCat: Array.from(byCat.entries()) };
  }, [lines, categories]);

  function needsMember(id: string) {
    return categories.some((cat) => cat.id === id && cat.requires_member);
  }

  async function saveBatch(e: FormEvent) {
    e.preventDefault();
    setError("");
    const valid = lines
      .map((l) => ({
        member_id: l.member_id || null,
        donor_name: l.donor_name?.trim() || null,
        category_id: l.category_id,
        amount: parseFloat(l.amount),
        method: l.method,
        reference: l.reference.trim() || null,
        note: l.note.trim() || null,
      }))
      .filter((l) => l.category_id && Number.isFinite(l.amount) && l.amount > 0);

    if (valid.length === 0) {
      setError("Enter at least one line with an amount greater than 0.");
      return;
    }
    setSavingBatch(true);
    try {
      await api.createContributionsBatch({
        received_on: batchDate,
        service_id: batchServiceId || null,
        items: valid,
      });
      notify(`Recorded ${valid.length} contribution${valid.length === 1 ? "" : "s"} (${formatCurrency(batchTotals.grand, currency)})`);
      setLines([
        { key: lineSeq++, member_id: "", category_id: activeCategories[0]?.id || "", amount: "", method: "cash", reference: "", note: "" },
      ]);
      loadMeta();
    } catch (err: any) {
      setError(err?.message || "Failed to save contributions");
    } finally {
      setSavingBatch(false);
    }
  }

  async function handleVoid(c: Contribution) {
    const reason = window.prompt(`Reason for voiding ${formatCurrency(c.amount, currency)} (${c.category_name}):`);
    if (!reason?.trim()) return;
    try {
      await api.voidContribution(c.id, reason.trim());
      notify("Contribution voided", { tone: "info" });
      loadHistory();
      loadMeta();
    } catch (err: any) {
      setError(err?.message || "Failed to void contribution");
    }
  }

  async function addCategory(e: FormEvent) {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setError("");
    try {
      const goal = newCatGoal.trim() ? parseFloat(newCatGoal) : null;
      await api.createGivingCategory({ name: newCatName.trim(), goal_amount: goal && goal > 0 ? goal : null });
      setNewCatName("");
      setNewCatGoal("");
      notify("Category added");
      loadMeta();
    } catch (err: any) {
      setError(err?.message || "Failed to add category");
    }
  }

  async function toggleCategoryActive(c: Category) {
    try {
      await api.updateGivingCategory(c.id, { is_active: !c.is_active });
      notify(c.is_active ? `${c.name} retired` : `${c.name} reactivated`, { tone: "info" });
      loadMeta();
    } catch (err: any) {
      setError(err?.message || "Failed to update category");
    }
  }

  async function deleteCategory(c: Category) {
    if (!window.confirm(`Delete unused category "${c.name}"?`)) return;
    try {
      await api.deleteGivingCategory(c.id);
      notify("Category deleted", { tone: "info" });
      loadMeta();
    } catch (err: any) {
      setError(err?.message || "Could not delete category");
    }
  }

  function exportHistoryCsv() {
    downloadCsv(
      "contributions",
      history.map((h) => ({
        date: h.received_on,
        giver: h.member_name || h.donor_name || "Anonymous",
        category: h.category_name,
        amount: h.amount,
        method: METHOD_LABEL[h.method] || h.method,
        reference: h.reference || "",
        note: h.note || "",
        recorded_by: h.recorded_by_name || "",
        voided: h.voided_at ? `YES: ${h.void_reason}` : "",
      }))
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>Giving &amp; tithes</h1>
        <Link to="/ledger" className="btn-secondary">
          Open Church Ledger
        </Link>
      </div>

      <div className="admin-filters" style={{ marginBottom: 20 }}>
        <button type="button" className={tab === "entry" ? "active" : ""} onClick={() => setTab("entry")}>
          Quick entry
        </button>
        <button type="button" className={tab === "history" ? "active" : ""} onClick={() => setTab("history")}>
          History
        </button>
        <button type="button" className={tab === "summary" ? "active" : ""} onClick={() => setTab("summary")}>
          Summary &amp; goals
        </button>
        <button type="button" className={tab === "categories" ? "active" : ""} onClick={() => setTab("categories")}>
          Categories
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      {tab === "entry" && (
        <form className="chart-card" onSubmit={saveBatch}>
          <h2 style={{ marginBottom: 6 }}>Record contributions</h2>
          <p className="subtitle" style={{ margin: "0 0 16px" }}>
            Select a member for every tithe. For other gifts, choose a member, enter a donor name or leave both blank.
            Each gift counts as ledger income automatically. Void corrections in Giving history.
          </p>

          <div className="form-row" style={{ marginBottom: 16, maxWidth: 560 }}>
            <div>
              <label>Date received</label>
              <input type="date" value={batchDate} onChange={(e) => setBatchDate(e.target.value)} required />
            </div>
            <div>
              <label>Service (optional)</label>
              <select value={batchServiceId} onChange={(e) => setBatchServiceId(e.target.value)}>
                <option value="">Not linked to a service</option>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.service_date.slice(0, 10)} · {s.name || s.service_type}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="table-wrap" style={{ marginBottom: 14 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Giver</th>
                  <th>Category</th>
                  <th>Amount ({currency})</th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th>Note</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.key}>
                    <td>
                      <select
                        aria-label="Member"
                        required={needsMember(l.category_id)}
                        value={l.member_id}
                        onChange={(e) => updateLine(l.key, { member_id: e.target.value, donor_name: "" })}
                        style={{ minWidth: 160 }}
                      >
                        <option value="">{needsMember(l.category_id) ? "Select member (required)" : "No member selected"}</option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>{m.full_name}</option>
                        ))}
                      </select>
                      {!l.member_id && !needsMember(l.category_id) && (
                        <input
                          aria-label="Optional donor name"
                          placeholder="Donor name (optional)"
                          value={l.donor_name || ""}
                          maxLength={120}
                          onChange={(e) => updateLine(l.key, { donor_name: e.target.value })}
                        />
                      )}
                    </td>
                    <td>
                      <select
                        aria-label="Giving category"
                        value={l.category_id}
                        onChange={(e) => updateLine(l.key, { category_id: e.target.value, donor_name: needsMember(e.target.value) ? "" : l.donor_name })}
                        style={{ minWidth: 140 }}
                      >
                        {activeCategories.map((c) => (
                          <option key={c.id} value={c.id}>{c.name}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={l.amount}
                        onChange={(e) => updateLine(l.key, { amount: e.target.value })}
                        style={{ width: 120 }}
                      />
                    </td>
                    <td>
                      <select
                        value={l.method}
                        onChange={(e) => updateLine(l.key, { method: e.target.value as any })}
                        style={{ minWidth: 120 }}
                      >
                        <option value="cash">Cash</option>
                        <option value="cheque">Cheque</option>
                        <option value="mmg">MMG</option>
                        <option value="bank_transfer">Bank transfer</option>
                      </select>
                    </td>
                    <td>
                      <input
                        placeholder="Ref / cheque #"
                        value={l.reference}
                        onChange={(e) => updateLine(l.key, { reference: e.target.value })}
                        style={{ minWidth: 110 }}
                      />
                    </td>
                    <td>
                      <input
                        placeholder="Optional note"
                        value={l.note}
                        onChange={(e) => updateLine(l.key, { note: e.target.value })}
                        style={{ minWidth: 120 }}
                      />
                    </td>
                    <td>
                      {lines.length > 1 && (
                        <button type="button" className="link-btn danger-link" onClick={() => removeLine(l.key)}>
                          Remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="batch-footer">
            <button type="button" className="btn-secondary" onClick={addLine}>
              + Add another line
            </button>
            <div className="batch-totals">
              {batchTotals.byCat.map(([cat, amt]) => (
                <span key={cat} className="badge badge-inactive">
                  {cat}: {formatCurrency(amt, currency)}
                </span>
              ))}
              <strong>Total: {formatCurrency(batchTotals.grand, currency)}</strong>
              <button type="submit" className="btn-primary" disabled={savingBatch || batchTotals.grand <= 0}>
                {savingBatch ? "Saving…" : "Save batch"}
              </button>
            </div>
          </div>
        </form>
      )}

      {tab === "history" && (
        <>
          <div className="filters" style={{ alignItems: "center" }}>
            <input type="date" aria-label="Giving date" value={filterDay} onChange={(e) => setFilterDay(e.target.value)} />
            <select value={filterCat} onChange={(e) => setFilterCat(e.target.value)}>
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <label className="checkbox-item">
              <input
                type="checkbox"
                checked={includeVoided}
                onChange={(e) => setIncludeVoided(e.target.checked)}
              />
              Show voided entries
            </label>
            <button type="button" className="btn-secondary" onClick={exportHistoryCsv} disabled={history.length === 0}>
              Export CSV
            </button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Giver</th>
                  <th>Category</th>
                  <th>Amount</th>
                  <th>Method</th>
                  <th>Recorded by</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {history.length === 0 && (
                  <tr>
                    <td colSpan={7} className="table-empty">No contributions recorded yet.</td>
                  </tr>
                )}
                {history.map((c) => (
                  <tr key={c.id} className={c.voided_at ? "row-voided" : ""}>
                    <td>{formatDateOnly(c.received_on)}</td>
                    <td>
                      {c.member_id ? (
                        <Link to={`/giving/statement/${c.member_id}`}>{c.member_name}</Link>
                      ) : (
                        <span style={{ color: "var(--text-muted)" }}>{c.donor_name || "Anonymous"}</span>
                      )}
                    </td>
                    <td>{c.category_name}</td>
                    <td><strong>{formatCurrency(c.amount, currency)}</strong></td>
                    <td>
                      {METHOD_LABEL[c.method] || c.method}
                      {c.reference ? ` · ${c.reference}` : ""}
                    </td>
                    <td>
                      {c.recorded_by_name || "—"}
                      {c.voided_at && (
                        <div className="void-meta">
                          Voided by {c.voided_by_name}: {c.void_reason}
                        </div>
                      )}
                    </td>
                    <td>
                      {!c.voided_at && (
                        <button type="button" className="link-btn danger-link" onClick={() => handleVoid(c)}>
                          Void
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === "summary" && (
        <>
          <div style={{ marginBottom: 16 }}>
            <DateRangePicker value={range} onChange={setRange} />
          </div>
          {summary && (
            <>
              <div className="stat-grid">
                <StatCard label="Total received" value={formatCurrency(summary.total, currency)} />
                <StatCard label="Previous period" value={formatCurrency(summary.previous_total, currency)} />
                <StatCard label="Contributions" value={summary.count} />
              </div>

              <div className="dashboard-grid">
                <div className="chart-card">
                  <h2>By category</h2>
                  <ul className="birthday-list">
                    {summary.by_category.map((c: any) => (
                      <li key={c.category_id} className="birthday-row">
                        <span>{c.name} ({c.count})</span>
                        <strong>{formatCurrency(c.total, currency)}</strong>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="chart-card">
                  <h2>By method</h2>
                  {summary.by_method.length === 0 ? (
                    <p className="chart-empty">No contributions in this period.</p>
                  ) : (
                    <ul className="birthday-list">
                      {summary.by_method.map((m: any) => (
                        <li key={m.method} className="birthday-row">
                          <span>{METHOD_LABEL[m.method] || m.method} ({m.count})</span>
                          <strong>{formatCurrency(m.total, currency)}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {summary.goals.length > 0 && (
                <div className="chart-card" style={{ marginTop: 18 }}>
                  <h2>Fund goals</h2>
                  {summary.goals.map((g: any) => {
                    const pct = Math.min(100, Math.round((g.raised / g.goal_amount) * 100));
                    return (
                      <div key={g.id} className="goal-bar-item">
                        <div className="birthday-row" style={{ border: "none", padding: "0 0 6px" }}>
                          <strong>{g.name}</strong>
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
                </div>
              )}
            </>
          )}
        </>
      )}

      {tab === "categories" && (
        <>
          <form className="inline-form" onSubmit={addCategory}>
            <input
              placeholder="New category name (e.g. Missions)"
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
            />
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder={`Optional goal (${currency})`}
              value={newCatGoal}
              onChange={(e) => setNewCatGoal(e.target.value)}
            />
            <button type="submit" className="btn-primary" disabled={!newCatName.trim()}>
              Add category
            </button>
          </form>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Records</th>
                  <th>Total</th>
                  <th>Goal</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.id}>
                    <td><strong>{c.name}</strong></td>
                    <td>
                      <span className={`badge ${c.is_active ? "badge-active" : "badge-inactive"}`}>
                        {c.is_active ? "Active" : "Retired"}
                      </span>
                    </td>
                    <td>{c.contribution_count}</td>
                    <td>{formatCurrency(c.total_amount, currency)}</td>
                    <td>{c.goal_amount ? formatCurrency(c.goal_amount, currency) : "—"}</td>
                    <td>
                      <div className="row-actions">
                        <button type="button" onClick={() => toggleCategoryActive(c)}>
                          {c.is_active ? "Retire" : "Reactivate"}
                        </button>
                        {c.contribution_count === 0 && (
                          <button type="button" className="danger" onClick={() => deleteCategory(c)}>
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
