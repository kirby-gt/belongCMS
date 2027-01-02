import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./AuthContext";
import { ThemeProvider } from "./ThemeContext";
import { ToastProvider } from "./components/Toast";
import ProtectedRoute from "./ProtectedRoute";
import SubscriptionGate from "./SubscriptionGate";
import SuperAdminRoute from "./SuperAdminRoute";
import RoleRoute from "./RoleRoute";
import Home from "./pages/Home";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import AcceptInvite from "./pages/AcceptInvite";
import Billing from "./pages/Billing";
import Guide from "./pages/Guide";
import Dashboard from "./pages/Dashboard";
import Attendance from "./pages/Attendance";
import MembersList from "./pages/MembersList";
import MemberForm from "./pages/MemberForm";
import MemberProfile from "./pages/MemberProfile";
import ImportMembers from "./pages/ImportMembers";
import Visitors from "./pages/Visitors";
import Ministries from "./pages/Ministries";
import Households from "./pages/Households";
import VisitorCheckin from "./pages/VisitorCheckin";
import Team from "./pages/Team";
import Giving from "./pages/Giving";
import GivingStatement from "./pages/GivingStatement";
import ChurchLedger from "./pages/ChurchLedger";
import Admin from "./pages/Admin";
import Reports from "./pages/Reports";
import ReportAttendanceSummary from "./pages/ReportAttendanceSummary";
import ReportAbsentees from "./pages/ReportAbsentees";
import ReportDirectory from "./pages/ReportDirectory";
import ReportMilestones from "./pages/ReportMilestones";
import ReportMinistryRoster from "./pages/ReportMinistryRoster";
import ReportGrowth from "./pages/ReportGrowth";

function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ToastProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<Signup />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/accept-invite" element={<AcceptInvite />} />
              <Route path="/welcome/:token" element={<VisitorCheckin />} />
              <Route element={<ProtectedRoute />}>
                <Route element={<RoleRoute roles={["admin", "treasurer"]} />}>
                  <Route path="/billing" element={<Billing />} />
                </Route>
                <Route path="/guide" element={<Guide />} />
                <Route element={<RoleRoute roles={["admin"]} />}>
                  <Route path="/team" element={<Team />} />
                </Route>
                <Route element={<SuperAdminRoute />}>
                  <Route path="/admin" element={<Admin />} />
                </Route>
                <Route element={<SubscriptionGate />}>
                  <Route path="/dashboard" element={<Dashboard />} />
                  <Route path="/attendance" element={<Attendance />} />
                  <Route path="/reports" element={<Reports />} />
                  <Route path="/reports/attendance" element={<ReportAttendanceSummary />} />
                  <Route path="/reports/absentees" element={<ReportAbsentees />} />
                  <Route path="/reports/directory" element={<ReportDirectory />} />
                  <Route path="/reports/milestones" element={<ReportMilestones />} />
                  <Route path="/reports/ministries" element={<ReportMinistryRoster />} />
                  <Route path="/reports/growth" element={<ReportGrowth />} />
                  <Route path="/members" element={<MembersList />} />
                  <Route path="/members/new" element={<MemberForm />} />
                  <Route path="/members/import" element={<ImportMembers />} />
                  <Route path="/members/:id" element={<MemberProfile />} />
                  <Route path="/members/:id/edit" element={<MemberForm />} />
                  <Route path="/visitors" element={<Visitors />} />
                  <Route path="/ministries" element={<Ministries />} />
                  <Route path="/households" element={<Households />} />
                  <Route element={<RoleRoute roles={["admin", "treasurer"]} />}>
                    <Route path="/giving" element={<Giving />} />
                    <Route path="/giving/statement/:memberId" element={<GivingStatement />} />
                    <Route path="/ledger" element={<ChurchLedger />} />
                  </Route>
                </Route>
              </Route>
            </Routes>
          </BrowserRouter>
        </ToastProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
