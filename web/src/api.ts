import type { InviteRole } from "./roles";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";

function getToken() {
  return localStorage.getItem("token");
}

function handleUnauthorized(path: string) {
  if (path === "/auth/login" || path === "/auth/signup" || path === "/auth/accept-invite") return;
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  window.dispatchEvent(new CustomEvent("belong:unauthorized"));
}

async function request(path: string, options: RequestInit = {}) {
  const token = getToken();
  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  if (res.status === 401) {
    handleUnauthorized(path);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || "Request failed");
  }
  if (res.status === 204) return null;
  return res.json();
}

export async function fetchProtectedImageUrl(photoPath: string): Promise<string> {
  const token = getToken();
  const res = await fetch(`${API_URL}${photoPath}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error("Failed to load image");
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export const api = {
  login: (email: string, password: string) =>
    request("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  signup: (data: { organization_name: string; admin_name: string; email: string; password: string }) =>
    request("/auth/signup", { method: "POST", body: JSON.stringify(data) }),
  forgotPassword: (email: string) =>
    request("/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) }),
  resetPassword: (token: string, password: string) =>
    request("/auth/reset-password", { method: "POST", body: JSON.stringify({ token, password }) }),
  previewInvite: (token: string) => request(`/auth/invites/${encodeURIComponent(token)}`),
  acceptInvite: (token: string, password: string) =>
    request("/auth/accept-invite", { method: "POST", body: JSON.stringify({ token, password }) }),

  getOrganization: () => request("/organizations/me"),
  updateOrgSettings: (data: { name?: string; currency?: string; fiscal_year_start_month?: number }) =>
    request("/organizations/settings", { method: "PATCH", body: JSON.stringify(data) }),
  submitPayment: (payment_reference: string) =>
    request("/organizations/subscribe", { method: "POST", body: JSON.stringify({ payment_reference }) }),
  rotateIntakeToken: () => request("/organizations/intake/rotate", { method: "POST" }),
  setIntakeEnabled: (enabled: boolean) =>
    request("/organizations/intake/toggle", { method: "POST", body: JSON.stringify({ enabled }) }),

  // Team management (admin only)
  getTeam: () => request("/team"),
  createTeamInvite: (data: { name: string; email: string; role: InviteRole }) =>
    request("/team/invites", { method: "POST", body: JSON.stringify(data) }),
  revokeTeamInvite: (id: string) => request(`/team/invites/${id}`, { method: "DELETE" }),
  updateTeamUserRole: (id: string, role: InviteRole) =>
    request(`/team/users/${id}`, { method: "PATCH", body: JSON.stringify({ role }) }),
  removeTeamUser: (id: string) => request(`/team/users/${id}`, { method: "DELETE" }),

  // Public visitor check-in (no auth required).
  getCheckinInfo: (token: string) => request(`/public/checkin/${token}`),
  submitCheckin: (
    token: string,
    data: {
      full_name: string;
      phone?: string;
      email?: string;
      address?: string;
      first_time?: boolean;
      prayer_request?: string;
    }
  ) => request(`/public/checkin/${token}`, { method: "POST", body: JSON.stringify(data) }),

  // Staff review of visitor check-ins.
  getVisitorCheckins: (status = "new") => request(`/visitor-checkins?status=${status}`),
  convertVisitorCheckin: (id: string) => request(`/visitor-checkins/${id}/convert`, { method: "POST" }),
  dismissVisitorCheckin: (id: string) => request(`/visitor-checkins/${id}/dismiss`, { method: "POST" }),

  // Platform super-admin (cross-tenant subscription management).
  getAdminOrganizations: (status = "") =>
    request(`/admin/organizations${status ? `?status=${status}` : ""}`),
  getOrgSubscription: (id: string) => request(`/admin/organizations/${id}/subscription`),
  activateOrg: (
    id: string,
    data: {
      months: number;
      expected_period_end: string | null;
      amount: number | null;
      reference: string;
      note: string;
    }
  ) => request(`/admin/organizations/${id}/activate`, { method: "POST", body: JSON.stringify(data) }),
  extendOrgTrial: (id: string, data: { days: number; note: string }) =>
    request(`/admin/organizations/${id}/extend-trial`, { method: "POST", body: JSON.stringify(data) }),
  cancelOrg: (id: string, note: string) =>
    request(`/admin/organizations/${id}/cancel`, { method: "POST", body: JSON.stringify({ note }) }),

  // Members
  getMembers: (params: Record<string, string> = {}) =>
    request(`/members?${new URLSearchParams(params)}`),
  getMember: (id: string) => request(`/members/${id}`),
  getMemberProfile: (id: string) => request(`/members/${id}/profile`),
  createMember: (data: any) => request("/members", { method: "POST", body: JSON.stringify(data) }),
  updateMember: (id: string, data: any) => request(`/members/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteMember: (id: string) => request(`/members/${id}`, { method: "DELETE" }),
  addMemberNote: (memberId: string, body: string) =>
    request(`/members/${memberId}/notes`, { method: "POST", body: JSON.stringify({ body }) }),
  deleteMemberNote: (memberId: string, noteId: string) =>
    request(`/members/${memberId}/notes/${noteId}`, { method: "DELETE" }),
  uploadMemberPhoto: async (id: string, file: File) => {
    const formData = new FormData();
    formData.append("photo", file);
    const token = getToken();
    const res = await fetch(`${API_URL}/members/${id}/photo`, {
      method: "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    });
    if (res.status === 401) handleUnauthorized(`/members/${id}/photo`);
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(body.error || "Request failed");
    }
    return res.json();
  },
  importMembers: (rows: any[], date_order: "dmy" | "mdy") =>
    request("/members/import", { method: "POST", body: JSON.stringify({ rows, date_order }) }),

  // Households
  getHouseholds: () => request("/households"),
  createHousehold: (data: any) => request("/households", { method: "POST", body: JSON.stringify(data) }),
  updateHousehold: (id: string, data: { name: string; address?: string | null }) =>
    request(`/households/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteHousehold: (id: string) => request(`/households/${id}`, { method: "DELETE" }),
  getHouseholdMembers: (id: string) => request(`/households/${id}/members`),

  // Ministries
  getMinistries: () => request("/ministries"),
  createMinistry: (data: { name: string }) => request("/ministries", { method: "POST", body: JSON.stringify(data) }),
  updateMinistry: (id: string, data: { name: string }) =>
    request(`/ministries/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteMinistry: (id: string) => request(`/ministries/${id}`, { method: "DELETE" }),
  getMinistryMembers: (id: string) => request(`/ministries/${id}/members`),

  getDashboardSummary: () => request("/dashboard/summary"),

  // Attendance
  createOrGetService: (service_date: string, service_type = "Sunday", name?: string) =>
    request("/attendance/services", {
      method: "POST",
      body: JSON.stringify({ service_date, service_type, name: name?.trim() || undefined }),
    }),
  getServices: () => request("/attendance/services"),
  updateService: (
    serviceId: string,
    data: { service_type?: string; name?: string | null; visitor_count?: number | null }
  ) => request(`/attendance/services/${serviceId}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteService: (serviceId: string) => request(`/attendance/services/${serviceId}`, { method: "DELETE" }),
  getServiceSummary: (serviceId: string) => request(`/attendance/services/${serviceId}/summary`),
  getServiceAttendance: (serviceId: string) => request(`/attendance/services/${serviceId}/attendance`),
  getMonthlyAttendance: (month: string) => request(`/attendance/monthly-summary?month=${month}`),
  checkIn: (serviceId: string, member_id: string, present: boolean) =>
    request(`/attendance/services/${serviceId}/checkin`, { method: "POST", body: JSON.stringify({ member_id, present }) }),

  // Reports
  getAttendanceSummaryReport: (start: string, end: string) =>
    request(`/reports/attendance-summary?${new URLSearchParams({ start, end })}`),
  getAbsenteesReport: (params: { weeks?: string; status?: string; ministry_id?: string } = {}) =>
    request(`/reports/absentees?${new URLSearchParams(params)}`),
  getMemberDirectoryReport: (params: { status?: string; ministry_id?: string; household_id?: string; sort?: string } = {}) =>
    request(`/reports/member-directory?${new URLSearchParams(params)}`),
  getMilestonesReport: (month: string) =>
    request(`/reports/milestones?${new URLSearchParams({ month })}`),
  getMinistryRosterReport: (ministry_id?: string) =>
    request(`/reports/ministry-roster${ministry_id ? `?${new URLSearchParams({ ministry_id })}` : ""}`),
  getGrowthReport: (start: string, end: string) =>
    request(`/reports/growth?${new URLSearchParams({ start, end })}`),

  // Giving (admin & treasurer)
  getGivers: () => request("/giving/givers"),
  getGivingCategories: () => request("/giving/categories"),
  createGivingCategory: (data: { name: string; goal_amount?: number | null }) =>
    request("/giving/categories", { method: "POST", body: JSON.stringify(data) }),
  updateGivingCategory: (id: string, data: { name?: string; is_active?: boolean; goal_amount?: number | null }) =>
    request(`/giving/categories/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteGivingCategory: (id: string) => request(`/giving/categories/${id}`, { method: "DELETE" }),
  getContributions: (params: Record<string, string> = {}) =>
    request(`/giving/contributions?${new URLSearchParams(params)}`),
  createContribution: (data: any) =>
    request("/giving/contributions", { method: "POST", body: JSON.stringify(data) }),
  createContributionsBatch: (data: any) =>
    request("/giving/contributions/batch", { method: "POST", body: JSON.stringify(data) }),
  voidContribution: (id: string, reason: string) =>
    request(`/giving/contributions/${id}/void`, { method: "POST", body: JSON.stringify({ reason }) }),
  getGivingSummary: (params: { start?: string; end?: string } = {}) =>
    request(`/giving/summary?${new URLSearchParams(params as Record<string, string>)}`),
  getMemberGivingStatement: (memberId: string, year: number) =>
    request(`/giving/members/${memberId}/statement?year=${year}`),

  // Annual Church Ledger (admin & treasurer)
  getLedger: (params: Record<string, string> = {}) =>
    request(`/ledger?${new URLSearchParams(params)}`),
  updateLedgerYear: (startYear: number, data: { opening_balance?: number; bank_balance?: number | null }) =>
    request(`/ledger/years/${startYear}`, { method: "PUT", body: JSON.stringify(data) }),
  createLedgerEntry: (data: any) =>
    request("/ledger/entries", { method: "POST", body: JSON.stringify(data) }),
  voidLedgerEntry: (id: string, reason: string) =>
    request(`/ledger/entries/${id}/void`, { method: "POST", body: JSON.stringify({ reason }) }),
};
