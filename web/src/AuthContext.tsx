import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";
import { api } from "./api";

export interface User {
  id: string;
  name: string;
  email: string;
  role: "admin" | "staff" | "leader" | "treasurer";
  organization_id: string;
  is_superadmin?: boolean;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  plan_status: "trialing" | "active" | "pending_review" | "canceled";
  trial_ends_at: string;
  current_period_end: string | null;
  payment_reference: string | null;
  payment_submitted_at: string | null;
  subscribed_at: string | null;
  public_intake_token: string;
  public_intake_enabled: boolean;
  currency?: string;
  fiscal_year_start_month?: number;
}

interface AuthContextValue {
  user: User | null;
  organization: Organization | null;
  orgLoading: boolean;
  orgError: string;
  login: (email: string, password: string) => Promise<void>;
  signup: (data: { organization_name: string; admin_name: string; email: string; password: string }) => Promise<void>;
  acceptInvite: (token: string, password: string) => Promise<void>;
  logout: () => void;
  refreshOrganization: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => {
    try {
      const stored = localStorage.getItem("user");
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [orgLoading, setOrgLoading] = useState(true);
  const [orgError, setOrgError] = useState("");

  const logout = useCallback(() => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setUser(null);
    setOrganization(null);
    setOrgError("");
  }, []);

  useEffect(() => {
    const onUnauthorized = () => logout();
    window.addEventListener("belong:unauthorized", onUnauthorized);
    return () => window.removeEventListener("belong:unauthorized", onUnauthorized);
  }, [logout]);

  const refreshOrganization = useCallback(async () => {
    if (!localStorage.getItem("token")) {
      setOrganization(null);
      setOrgError("");
      setOrgLoading(false);
      return;
    }
    setOrgLoading(true);
    setOrgError("");
    try {
      const org = await api.getOrganization();
      setOrganization(org);
    } catch (err: any) {
      setOrgError(err?.message || "Could not load organization details");
    } finally {
      setOrgLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshOrganization();
  }, [user, refreshOrganization]);

  async function login(email: string, password: string) {
    const res = await api.login(email, password);
    localStorage.setItem("token", res.token);
    localStorage.setItem("user", JSON.stringify(res.user));
    setUser(res.user);
  }

  async function signup(data: { organization_name: string; admin_name: string; email: string; password: string }) {
    const res = await api.signup(data);
    localStorage.setItem("token", res.token);
    localStorage.setItem("user", JSON.stringify(res.user));
    setUser(res.user);
  }

  async function acceptInvite(token: string, password: string) {
    const res = await api.acceptInvite(token, password);
    localStorage.setItem("token", res.token);
    localStorage.setItem("user", JSON.stringify(res.user));
    setUser(res.user);
  }

  return (
    <AuthContext.Provider
      value={{ user, organization, orgLoading, orgError, login, signup, acceptInvite, logout, refreshOrganization }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
