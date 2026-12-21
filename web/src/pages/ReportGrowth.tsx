import { useEffect, useState } from "react";
import { api } from "../api";
import { iso } from "../dateRange";
import DateRangePicker from "../components/DateRangePicker";
import ReportView from "../components/ReportView";
import { downloadCsv } from "../reportCsv";

interface GrowthData {
  generated_at: string;
  start: string;
  end: string;
  enrolments: { new_status: string; count: number }[];
  transitions: { old_status: string; new_status: string; count: number }[];
  monthly: { month: string; enrolled: number; converted_to_member: number; converted_to_new_convert: number }[];
}

export default function ReportGrowth() {
  const [range, setRange] = useState(() => {
    const now = new Date();
    return {
      start: iso(new Date(now.getFullYear(), 0, 1)),
      end: iso(now),
    };
  });
  const [data, setData] = useState<GrowthData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    setLoading(true);
    setError("");
    api
      .getGrowthReport(range.start, range.end)
      .then(setData)
      .catch((e) => setError(e.message || "Failed to load growth report"))
      .finally(() => setLoading(false));
  }, [range.start, range.end]);

  function handleCsv() {
    if (!data) return;
    downloadCsv(
      `growth_${data.start}_${data.end}`,
      data.monthly.map((m) => ({
        month: m.month,
        new_enrolments: m.enrolled,
        converted_to_new_convert: m.converted_to_new_convert,
        converted_to_member: m.converted_to_member,
      }))
    );
  }

  return (
    <ReportView
      title="Growth & conversion pipeline"
      description="Track new enrolments and how people move from Visitor to New convert to Member."
      filters={<DateRangePicker value={range} onChange={setRange} />}
      onDownloadCsv={handleCsv}
      canDownload={Boolean(data && (data.monthly.length > 0 || data.transitions.length > 0))}
      loading={loading && !data}
      error={error}
      generatedAt={data?.generated_at}
      filterSummary={`${range.start} to ${range.end}`}
    >
      {data && (
        <>
          <div className="dashboard-grid" style={{ marginBottom: 20 }}>
            <div className="chart-card">
              <h2>New enrolments by starting status</h2>
              {data.enrolments.length === 0 ? (
                <p className="chart-empty">No new enrolments in this period.</p>
              ) : (
                <ul className="birthday-list">
                  {data.enrolments.map((e) => (
                    <li key={e.new_status} className="birthday-row">
                      <span>{e.new_status}</span>
                      <strong>{e.count}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="chart-card">
              <h2>Status transitions</h2>
              {data.transitions.length === 0 ? (
                <p className="chart-empty">No status changes in this period.</p>
              ) : (
                <ul className="birthday-list">
                  {data.transitions.map((t) => (
                    <li key={`${t.old_status}-${t.new_status}`} className="birthday-row">
                      <span>{t.old_status} → {t.new_status}</span>
                      <strong>{t.count}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <h2 className="report-subhead">Month by month</h2>
          {data.monthly.length === 0 ? (
            <p className="report-status">No activity recorded in this period.</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>New enrolments</th>
                    <th>Became New convert</th>
                    <th>Became Member</th>
                  </tr>
                </thead>
                <tbody>
                  {data.monthly.map((m) => (
                    <tr key={m.month}>
                      <td>{m.month}</td>
                      <td>{m.enrolled}</td>
                      <td>{m.converted_to_new_convert}</td>
                      <td>{m.converted_to_member}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </ReportView>
  );
}
