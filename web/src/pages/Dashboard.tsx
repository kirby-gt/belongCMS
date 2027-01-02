import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { seesFinance } from "../roles";
import { parseDateOnly } from "../format";
import GivingCard from "../components/GivingCard";
import StatCard from "../components/charts/StatCard";
import ChartCard from "../components/charts/ChartCard";
import BarChart from "../components/charts/BarChart";
import LineChart from "../components/charts/LineChart";

interface DashboardSummary {
  totals: { members: number; households: number; ministries: number; pending_visitors?: number };
  members_by_status: { status: string; count: number }[];
  members_by_ministry: { name: string; count: number }[];
  membership_growth: { month: string; count: number }[];
  attendance_trend: { service_date: string; service_type: string; present: number; total: number }[];
  attendance_this_month: {
    month: string;
    attended_service_count: number;
    average_attendance: number | null;
    sunday_average_attendance: number | null;
    total_visitors: number;
  };
  upcoming_birthdays: {
    id: string;
    full_name: string;
    date_of_birth: string;
    next_birthday: string;
    days_until: number;
    turning_age: number;
  }[];
}

const STATUS_COLORS: Record<string, string> = {
  Member: "var(--chart-status-1)",
  "New convert": "var(--chart-status-2)",
  Visitor: "var(--chart-status-3)",
  Inactive: "var(--chart-status-4)",
};

function formatMonth(month: string) {
  const [year, m] = month.split("-").map(Number);
  return new Date(year, m - 1, 1).toLocaleDateString("en-US", { month: "short" });
}

function formatServiceDate(date: string) {
  return parseDateOnly(date).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatBirthday(b: { next_birthday: string; days_until: number }) {
  if (b.days_until === 0) return "Today";
  if (b.days_until === 1) return "Tomorrow";
  return parseDateOnly(b.next_birthday).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export default function Dashboard() {
  const { user } = useAuth();
  const canSeeGiving = seesFinance(user?.role);
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState("");
  const [checklistDismissed, setChecklistDismissed] = useState(
    () => localStorage.getItem("belong_onboarding_dismissed") === "1"
  );

  const load = useCallback(() => {
    setError("");
    api
      .getDashboardSummary()
      .then(setData)
      .catch((err) => setError(err?.message || "Failed to load dashboard"));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error) {
    return (
      <div className="page">
        <div className="page-header">
          <h1>Dashboard</h1>
        </div>
        <p className="error">{error}</p>
        <button type="button" className="btn-primary" onClick={load}>
          Try again
        </button>
      </div>
    );
  }

  if (!data) {
    return <div className="page">Loading…</div>;
  }

  const thisMonth = new Date(
    Number(data.attendance_this_month.month.slice(0, 4)),
    Number(data.attendance_this_month.month.slice(5, 7)) - 1,
    1
  ).toLocaleDateString(undefined, { month: "long" });

  const hasMembers = data.totals.members > 0;
  const hasAttendance = data.attendance_trend.length > 0;
  const showChecklist = !checklistDismissed && (!hasMembers || !hasAttendance);
  const pendingVisitors = data.totals.pending_visitors ?? 0;

  function dismissChecklist() {
    localStorage.setItem("belong_onboarding_dismissed", "1");
    setChecklistDismissed(true);
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>Dashboard</h1>
        <Link to="/members/new" className="btn-primary">
          Add member
        </Link>
      </div>

      {showChecklist && (
        <div className="onboarding-card">
          <div className="onboarding-head">
            <div>
              <h2>Get your church set up</h2>
              <p className="subtitle" style={{ margin: "4px 0 0" }}>
                Three quick steps to get the most out of Belong.
              </p>
            </div>
            <button type="button" className="link-btn" onClick={dismissChecklist}>
              Dismiss
            </button>
          </div>
          <ol className="onboarding-steps">
            <li className={hasMembers ? "done" : ""}>
              <span className="step-check">{hasMembers ? "✓" : "1"}</span>
              <div>
                <strong>Add or import your members</strong>
                <p>
                  <Link to="/members/import">Upload a CSV spreadsheet</Link> or{" "}
                  <Link to="/members/new">add your first member</Link>.
                </p>
              </div>
            </li>
            <li>
              <span className="step-check">2</span>
              <div>
                <strong>Print your visitor check-in QR code</strong>
                <p>
                  Place it at the welcome desk so guests check themselves in on <Link to="/visitors">Visitors</Link>.
                </p>
              </div>
            </li>
            <li className={hasAttendance ? "done" : ""}>
              <span className="step-check">{hasAttendance ? "✓" : "3"}</span>
              <div>
                <strong>Record your first service</strong>
                <p>
                  Take attendance on <Link to="/attendance">Attendance</Link> to unlock absentee &amp; growth reports.
                </p>
              </div>
            </li>
          </ol>
        </div>
      )}

      <div className="stat-grid">
        <StatCard label="Total members" value={data.totals.members} to="/members" />
        <StatCard label="Households" value={data.totals.households} to="/households" />
        <StatCard label="Ministries" value={data.totals.ministries} to="/ministries" />
        <StatCard
          label={`Avg. attendance (${thisMonth})`}
          value={data.attendance_this_month.average_attendance ?? "—"}
          to="/attendance"
        />
        <StatCard
          label={pendingVisitors > 0 ? "Pending visitor check-ins" : `Visitors (${thisMonth})`}
          value={pendingVisitors > 0 ? pendingVisitors : data.attendance_this_month.total_visitors}
          to="/visitors"
        />
        <StatCard
          label="Birthdays this week"
          value={data.upcoming_birthdays.length}
          to="/reports/milestones"
        />
      </div>

      <div className="dashboard-grid">
        {canSeeGiving && <GivingCard />}

        <div className="chart-card">
          <div className="chart-card-header">
            <div>
              <h2>Upcoming birthdays</h2>
              <p className="chart-card-subtitle">Next 7 days</p>
            </div>
          </div>
          {data.upcoming_birthdays.length === 0 ? (
            <p className="chart-empty">No birthdays in the next 7 days</p>
          ) : (
            <ul className="birthday-list">
              {data.upcoming_birthdays.map((b) => (
                <li key={`${b.id}-${b.next_birthday}`} className="birthday-row">
                  <Link to={`/members/${b.id}`} className="birthday-name">
                    {b.full_name}
                  </Link>
                  <span className="birthday-meta">
                    {formatBirthday(b)} · turns {b.turning_age}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <ChartCard
          title="Members by status"
          tableHeaders={["Status", "Members"]}
          tableRows={data.members_by_status.map((s) => [s.status, s.count])}
        >
          <BarChart
            data={data.members_by_status.map((s) => ({ label: s.status, value: s.count, color: STATUS_COLORS[s.status] }))}
          />
        </ChartCard>

        <ChartCard
          title="Members by ministry"
          tableHeaders={["Ministry", "Members"]}
          tableRows={data.members_by_ministry.map((m) => [m.name, m.count])}
        >
          <BarChart data={data.members_by_ministry.map((m) => ({ label: m.name, value: m.count }))} />
        </ChartCard>

        <ChartCard
          title="Membership growth"
          subtitle="New members by date joined, last 12 months"
          tableHeaders={["Month", "New members"]}
          tableRows={data.membership_growth.map((g) => [formatMonth(g.month), g.count])}
        >
          <LineChart
            data={data.membership_growth.map((g) => ({ x: g.month, y: g.count }))}
            formatX={formatMonth}
          />
        </ChartCard>

        <ChartCard
          title="Attendance trend"
          subtitle={`Members checked in, last ${data.attendance_trend.length} service${data.attendance_trend.length === 1 ? "" : "s"}`}
          tableHeaders={["Service date", "Type", "Present", "Total checked"]}
          tableRows={data.attendance_trend.map((s) => [formatServiceDate(s.service_date), s.service_type, s.present, s.total])}
        >
          <LineChart
            data={data.attendance_trend.map((s) => ({ x: s.service_date, y: s.present }))}
            formatX={formatServiceDate}
          />
        </ChartCard>
      </div>
    </div>
  );
}
