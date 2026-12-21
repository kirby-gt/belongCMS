import { Navigate, Outlet } from "react-router-dom";
import { useAuth, type User } from "./AuthContext";

export default function RoleRoute({ roles }: { roles: User["role"][] }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}
