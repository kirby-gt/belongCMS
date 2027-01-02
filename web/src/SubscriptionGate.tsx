import { Outlet, Link } from "react-router-dom";
import { useAuth } from "./AuthContext";
import { seesFinance } from "./roles";
import { hasAccess } from "./subscription";

export default function SubscriptionGate() {
  const { user, organization, orgLoading, orgError, refreshOrganization } = useAuth();

  if (orgLoading) {
    return <div className="page">Loading…</div>;
  }

  if (orgError || !organization) {
    return (
      <div className="gate-page">
        <div className="gate-card">
          <img src="/logo.png" alt="Belong" className="login-logo" />
          <h1>Couldn't load your church</h1>
          <p className="subtitle">{orgError || "Please try again or sign back in."}</p>
          <button type="button" className="btn-primary" onClick={() => refreshOrganization()}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (hasAccess(organization)) return <Outlet />;

  const canPay = seesFinance(user?.role);
  let statusText: string;
  if (organization.plan_status === "pending_review") {
    statusText = "We're verifying your payment. This usually only takes a short while — check back soon.";
  } else if (!canPay) {
    statusText = "Your church's subscription has ended. Ask your church's admin or treasurer to renew it.";
  } else if (organization.current_period_end) {
    statusText =
      "Your subscription has lapsed. Submit your latest payment reference so we can verify it and restore access.";
  } else {
    statusText = "Your free trial has ended. Subscribe to keep using the app.";
  }

  return (
    <div className="gate-page">
      <div className="gate-card">
        <img src="/logo.png" alt="Belong" className="login-logo" />
        <h1>Subscription required</h1>
        <p className="subtitle">{statusText}</p>
        {canPay && (
          <Link to="/billing" className="btn-primary">
            Go to billing
          </Link>
        )}
      </div>
    </div>
  );
}
