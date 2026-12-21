import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { formatCurrency, formatDateOnly } from "../format";
import { downloadCsv } from "../reportCsv";

interface StatementData {
  year: number;
  member: { id: string; full_name: string; address: string | null; email: string | null; phone: string | null };
  total: number;
  by_category: { name: string; amount: number }[];
  items: { id: string; received_on: string; category_name: string; method: string; reference: string | null; amount: number; note: string | null }[];
}

export default function GivingStatement() {
  const { memberId } = useParams();
  const { organization } = useAuth();
  const currency = organization?.currency || "GYD";
  const [year, setYear] = useState(new Date().getFullYear());
  const [data, setData] = useState<StatementData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!memberId) return;
    setError("");
    api
      .getMemberGivingStatement(memberId, year)
      .then(setData)
      .catch((err) => setError(err?.message || "Failed to load statement"));
  }, [memberId, year]);

  function handleCsv() {
    if (!data) return;
    downloadCsv(
      `giving_statement_${data.year}_${data.member.full_name.replace(/\s+/g, "_")}`,
      data.items.map((i) => ({
        date: i.received_on,
        category: i.category_name,
        method: i.method,
        reference: i.reference || "",
        amount: i.amount,
        note: i.note || "",
      }))
    );
  }

  const currentYear = new Date().getFullYear();
  const years = [currentYear, currentYear - 1, currentYear - 2, currentYear - 3];

  return (
    <div className="page">
      <div className="no-print">
        <Link to={memberId ? `/members/${memberId}` : "/giving"} className="link-btn back-link">
          ‹ Back to profile
        </Link>
        <div className="page-header">
          <h1>Giving statement</h1>
          <div className="header-actions">
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ width: 110 }}>
              {years.map((y) => (
                <option key={y} value={y}>{y}</option>
              ))}
            </select>
            <button type="button" className="btn-secondary" onClick={handleCsv} disabled={!data || data.items.length === 0}>
              Download CSV
            </button>
            <button type="button" className="btn-primary" onClick={() => window.print()} disabled={!data}>
              Print / PDF
            </button>
          </div>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {!data && !error && <p>Loading statement…</p>}

      {data && (
        <div className="chart-card">
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 16, marginBottom: 20 }}>
            <div>
              <h2 style={{ fontSize: 20, margin: "0 0 4px" }}>{organization?.name}</h2>
              <p className="subtitle" style={{ margin: 0 }}>Annual Giving Statement · {data.year}</p>
            </div>
            <div style={{ textAlign: "right" }}>
              <strong>{data.member.full_name}</strong>
              {data.member.address && <div className="subtitle" style={{ margin: 0 }}>{data.member.address}</div>}
              {data.member.email && <div className="subtitle" style={{ margin: 0 }}>{data.member.email}</div>}
            </div>
          </div>

          <div className="dashboard-grid" style={{ marginBottom: 20 }}>
            <div className="stat-card">
              <div className="stat-label">Total contributions ({data.year})</div>
              <div className="stat-value">{formatCurrency(data.total, currency)}</div>
            </div>
            <div>
              <ul className="birthday-list">
                {data.by_category.map((c) => (
                  <li key={c.name} className="birthday-row">
                    <span>{c.name}</span>
                    <strong>{formatCurrency(c.amount, currency)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {data.items.length === 0 ? (
            <p className="subtitle">No contributions recorded for {data.year}.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Method</th>
                    <th>Reference</th>
                    <th style={{ textAlign: "right" }}>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((i) => (
                    <tr key={i.id}>
                      <td>{formatDateOnly(i.received_on)}</td>
                      <td>{i.category_name}</td>
                      <td>{i.method}</td>
                      <td>{i.reference || "—"}</td>
                      <td style={{ textAlign: "right" }}>{formatCurrency(i.amount, currency)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td colSpan={4}><strong>Total</strong></td>
                    <td style={{ textAlign: "right" }}><strong>{formatCurrency(data.total, currency)}</strong></td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
