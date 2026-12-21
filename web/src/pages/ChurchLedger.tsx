import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { formatCurrency, formatDateOnly, todayISO } from "../format";
import StatCard from "../components/charts/StatCard";
import { useToast } from "../components/Toast";
import { downloadCsv } from "../reportCsv";

interface LedgerEntry {
  source: "giving" | "manual";
  giving_category_id: string | null;
  id: string;
  entry_date: string;
  entry_type: "income" | "expense";
  category: string;
  details: string | null;
  amount: number;
  reference: string | null;
  recorded_by_name: string | null;
  voided_at: string | null;
  voided_by_name: string | null;
  void_reason: string | null;
}

interface MonthRow {
  month: string;
  label: string;
  income: number;
  expenses: number;
  net: number;
  balance: number;
}

interface LedgerData {
  start_year: number;
  start_month: number;
  label: string;
  start: string;
  end: string;
  opening_balance: number;
  carried_forward: boolean;
  total_income: number;
  total_expenses: number;
  surplus_deficit: number;
  closing_balance: number;
  bank_balance: number | null;
  cash_on_hand: number | null;
  monthly: MonthRow[];
  entries: LedgerEntry[];
}

const DEFAULT_CATEGORIES = [
  "Rental income",
  "Utilities",
  "Maintenance",
  "Benevolence",
  "Salaries / Stipend",
  "Supplies",
  "Other",
];

function initialStartYear(startMonth: number) {
  const now = new Date();
  return now.getMonth() + 1 >= startMonth ? now.getFullYear() : now.getFullYear() - 1;
}

export default function ChurchLedger() {
  const { organization } = useAuth();
  const { notify } = useToast();
  const currency = organization?.currency || "GYD";
  const startMonth = organization?.fiscal_year_start_month || 9;

  const [startYear, setStartYear] = useState(() => initialStartYear(startMonth));
  const [monthFilter, setMonthFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [data, setData] = useState<LedgerData | null>(null);
  const [error, setError] = useState("");

  // Add entry form
  const [entryDate, setEntryDate] = useState(todayISO());
  const [entryType, setEntryType] = useState<"income" | "expense">("income");
  const [category, setCategory] = useState("");
  const [details, setDetails] = useState("");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [saving, setSaving] = useState(false);

  // Year-end bank/opening reconciliation
  const [openingInput, setOpeningInput] = useState("");
  const [bankInput, setBankInput] = useState("");
  const [savingYear, setSavingYear] = useState(false);

  const load = useCallback(() => {
    setError("");
    const params: Record<string, string> = { year: String(startYear) };

    api
      .getLedger(params)
      .then((res: LedgerData) => {
        setData(res);
        setOpeningInput(String(res.opening_balance));
        setBankInput(res.bank_balance != null ? String(res.bank_balance) : "");
      })
      .catch((err) => setError(err?.message || "Failed to load ledger"));
  }, [startYear]);

  useEffect(() => {
    load();
  }, [load]);

  async function addEntry(e: FormEvent) {
    e.preventDefault();
    const num = parseFloat(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError("Amount must be greater than 0.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api.createLedgerEntry({
        entry_date: entryDate,
        entry_type: entryType,
        category: category.trim(),
        details: details.trim() || null,
        amount: num,
        reference: reference.trim() || null,
      });
      setDetails("");
      setAmount("");
      setReference("");
      notify("Ledger entry added");
      load();
    } catch (err: any) {
      setError(err?.message || "Could not add entry");
    } finally {
      setSaving(false);
    }
  }

  async function voidEntry(entry: LedgerEntry) {
    const reason = window.prompt(`Reason for voiding ${formatCurrency(entry.amount, currency)} (${entry.category}):`);
    if (!reason?.trim()) return;
    try {
      await api.voidLedgerEntry(entry.id, reason.trim());
      notify("Entry voided", { tone: "info" });
      load();
    } catch (err: any) {
      setError(err?.message || "Could not void entry");
    }
  }

  async function saveYearBalances(e: FormEvent) {
    e.preventDefault();
    setSavingYear(true);
    setError("");
    try {
      const opening = openingInput.trim() === "" ? 0 : parseFloat(openingInput);
      const bank = bankInput.trim() === "" ? null : parseFloat(bankInput);
      await api.updateLedgerYear(startYear, { opening_balance: opening, bank_balance: bank });
      notify("Year balances saved");
      load();
    } catch (err: any) {
      setError(err?.message || "Could not save year balances");
    } finally {
      setSavingYear(false);
    }
  }

  const categories = [...new Set(data?.entries.map((e) => e.category))].sort();
  const entries = (data?.entries ?? []).filter((e) =>
    (!monthFilter || e.entry_date.startsWith(monthFilter)) &&
    (!typeFilter || e.entry_type === typeFilter) &&
    (!categoryFilter || e.category === categoryFilter)
  );
  const net = entries.reduce((sum, e) =>
    sum + (e.entry_type === "income" ? 1 : -1) * Math.round(e.amount * 100), 0) / 100;

  function exportCsv() {
    if (!data) return;
    downloadCsv(
      `church_ledger_${data.label}`,
      entries.map((e) => ({
        source: e.source,
        date: e.entry_date,
        type: e.entry_type,
        category: e.category,
        details: e.details || "",
        reference: e.reference || "",
        amount: e.amount,
        recorded_by: e.recorded_by_name || "",
      }))
    );
  }

  const baseYear = initialStartYear(startMonth);
  const yearOptions = [baseYear + 1, baseYear, baseYear - 1, baseYear - 2, baseYear - 3];

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Church Ledger</h1>
          <p className="subtitle" style={{ margin: "4px 0 0" }}>
            Income, expenses and closing balance, one financial year at a time. Amounts in {currency}.
          </p>
        </div>
        <div className="header-actions">
          <select
            value={startYear}
            onChange={(e) => {
              setStartYear(Number(e.target.value));
              setMonthFilter("");
              setCategoryFilter("");
            }}
            style={{ width: 140 }}
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                FY {startMonth === 1 ? y : `${y}-${String(y + 1).slice(-2)}`}
              </option>
            ))}
          </select>
          <button type="button" className="btn-secondary" onClick={exportCsv} disabled={!data || entries.length === 0}>
            Export CSV
          </button>
          <button type="button" className="btn-secondary no-print" onClick={() => window.print()}>
            Print / PDF
          </button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      {data && (
        <>
          <div className="stat-grid">
            <StatCard
              label={data.carried_forward ? "Opening balance (carried forward)" : "Opening balance"}
              value={formatCurrency(data.opening_balance, currency)}
            />
            <StatCard label="Income" value={formatCurrency(data.total_income, currency)} />
            <StatCard label="Expenses" value={formatCurrency(data.total_expenses, currency)} />
            <StatCard
              label={data.surplus_deficit >= 0 ? "Surplus" : "Deficit"}
              value={formatCurrency(Math.abs(data.surplus_deficit), currency)}
            />
            <StatCard label="Closing balance" value={formatCurrency(data.closing_balance, currency)} />
          </div>

          <div className="chart-card no-print" style={{ marginBottom: 20 }}>
            <h2>Other income and expenses</h2>
            <p className="subtitle">
              <Link to="/giving">Record gifts in Giving</Link>. Daily totals appear here automatically. Correct gifts in Giving history.
            </p>
            <form className="ledger-entry-form" onSubmit={addEntry}>
              <input type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} required />
              <select value={entryType} onChange={(e) => setEntryType(e.target.value as any)}>
                <option value="income">Income</option>
                <option value="expense">Expense</option>
              </select>
              <input
                list="ledger-cats"
                placeholder="Category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                required
              />
              <datalist id="ledger-cats">
                {DEFAULT_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              <input placeholder="Details" value={details} onChange={(e) => setDetails(e.target.value)} />
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder={`Amount (${currency})`}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
              <button type="submit" className="btn-primary" disabled={saving}>
                {saving ? "Adding…" : "Add entry"}
              </button>
            </form>
          </div>

          <div className="page-header" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Ledger ({data.label})</h2>
            <div className="filters no-print" style={{ margin: 0 }}>
              <select value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)}>
                <option value="">All months</option>
                {data.monthly.map((m) => (
                  <option key={m.month} value={m.month}>{m.label}</option>
                ))}
              </select>
              <select aria-label="Ledger category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                <option value="">All categories</option>
                {categories.map((name) => <option key={name}>{name}</option>)}
              </select>
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">Income &amp; Expenses</option>
                <option value="income">Income only</option>
                <option value="expense">Expenses only</option>
              </select>
            </div>
          </div>

          <p className="subtitle">
            {[monthFilter || "All months", categoryFilter || "All categories", typeFilter || "Income and expenses"].join(" · ")}
            {" · "}{entries.length} entries · Net <strong>{formatCurrency(net, currency)}</strong>
          </p>
          <div className="table-wrap" style={{ marginBottom: 24 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Category</th>
                  <th>Details</th>
                  <th style={{ textAlign: "right" }}>Amount</th>
                  <th className="no-print" />
                </tr>
              </thead>
              <tbody>
                {entries.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="table-empty">
                      No entries for this selection.
                    </td>
                  </tr>
                ) : (
                  entries.map((e) => (
                    <tr key={e.id}>
                      <td>{formatDateOnly(e.entry_date)}</td>
                      <td>
                        <span className={`badge ${e.entry_type === "income" ? "badge-active" : "badge-pending-review"}`}>
                          {e.entry_type === "income" ? "Income" : "Expense"}
                        </span>
                      </td>
                      <td>{e.category}{e.source === "giving" && <small> · Giving</small>}</td>
                      <td>{e.details || "—"}</td>
                      <td style={{ textAlign: "right" }}>
                        <strong>{formatCurrency(e.amount, currency)}</strong>
                      </td>
                      <td className="no-print">
                        {e.source === "giving" ? (
                          <Link to={`/giving?date=${e.entry_date}&category=${e.giving_category_id}`}>View gifts</Link>
                        ) : (
                          <button type="button" className="link-btn danger-link" onClick={() => voidEntry(e)}>Void</button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <h2 style={{ fontSize: 16, marginBottom: 10 }}>Month by month · Full financial year</h2>
          <div className="table-wrap" style={{ marginBottom: 24 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th style={{ textAlign: "right" }}>Income</th>
                  <th style={{ textAlign: "right" }}>Expenses</th>
                  <th style={{ textAlign: "right" }}>Net</th>
                  <th style={{ textAlign: "right" }}>Balance</th>
                </tr>
              </thead>
              <tbody>
                {data.monthly.map((m) => (
                  <tr key={m.month}>
                    <td>{m.label}</td>
                    <td style={{ textAlign: "right" }}>{formatCurrency(m.income, currency)}</td>
                    <td style={{ textAlign: "right" }}>{formatCurrency(m.expenses, currency)}</td>
                    <td style={{ textAlign: "right" }}>{formatCurrency(m.net, currency)}</td>
                    <td style={{ textAlign: "right" }}><strong>{formatCurrency(m.balance, currency)}</strong></td>
                  </tr>
                ))}
                <tr>
                  <td><strong>Year</strong></td>
                  <td style={{ textAlign: "right" }}><strong>{formatCurrency(data.total_income, currency)}</strong></td>
                  <td style={{ textAlign: "right" }}><strong>{formatCurrency(data.total_expenses, currency)}</strong></td>
                  <td style={{ textAlign: "right" }}><strong>{formatCurrency(data.surplus_deficit, currency)}</strong></td>
                  <td style={{ textAlign: "right" }}><strong>{formatCurrency(data.closing_balance, currency)}</strong></td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="chart-card">
            <h2>Bank and cash at year end</h2>
            <p className="subtitle" style={{ margin: "0 0 14px" }}>
              Enter the book bank balance (bank statement less uncleared cheques). Cash on hand is the closing balance
              less the bank.
            </p>
            <form className="form-row" onSubmit={saveYearBalances} style={{ alignItems: "end" }}>
              <div>
                <label>Opening balance ({currency})</label>
                <input
                  type="number"
                  step="0.01"
                  value={openingInput}
                  onChange={(e) => setOpeningInput(e.target.value)}
                />
              </div>
              <div>
                <label>Bank balance, book ({currency})</label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="enter bank"
                  value={bankInput}
                  onChange={(e) => setBankInput(e.target.value)}
                />
              </div>
              <div>
                <label>Cash on hand</label>
                <div className="cash-readout">
                  {data.cash_on_hand != null ? formatCurrency(data.cash_on_hand, currency) : "Enter bank balance"}
                </div>
              </div>
              <div>
                <button type="submit" className="btn-primary no-print" disabled={savingYear}>
                  {savingYear ? "Saving…" : "Save balances"}
                </button>
              </div>
            </form>
          </div>
        </>
      )}
    </div>
  );
}
