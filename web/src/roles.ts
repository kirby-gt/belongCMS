export type Role = "admin" | "secretary" | "treasurer" | "staff" | "leader";

// The one admin is set at signup, so it can't be handed out from the Team page.
export type InviteRole = Exclude<Role, "admin">;

export const INVITE_ROLES: { value: InviteRole; label: string; description: string }[] = [
  {
    value: "secretary",
    label: "Secretary",
    description: "Everything staff can do, plus deleting members and managing the visitor QR code. No giving, ledger or billing.",
  },
  {
    value: "treasurer",
    label: "Treasurer",
    description: "Everything staff can do, plus giving, the church ledger and billing.",
  },
  {
    value: "staff",
    label: "Staff",
    description: "Members, households, ministries, visitors, attendance and reports.",
  },
  { value: "leader", label: "Leader", description: "The same access as staff." },
];

// These only decide what to show. The API makes the same checks with requireRole().
export function seesFinance(role: Role | undefined) {
  return role === "admin" || role === "treasurer";
}

export function managesRecords(role: Role | undefined) {
  return role === "admin" || role === "secretary";
}
