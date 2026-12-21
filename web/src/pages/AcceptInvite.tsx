import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";

interface InviteInfo {
  name: string;
  email: string;
  role: string;
  organization_name: string;
}

export default function AcceptInvite() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const navigate = useNavigate();
  const { acceptInvite } = useAuth();

  const [info, setInfo] = useState<InviteInfo | null>(null);
  const [loadError, setLoadError] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!token) {
      setLoadError("Missing invitation token.");
      return;
    }
    api
      .previewInvite(token)
      .then(setInfo)
      .catch((err) => setLoadError(err?.message || "This invitation link is invalid or has expired."));
  }, [token]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      await acceptInvite(token, password);
      navigate("/dashboard");
    } catch (err: any) {
      setError(err?.message || "Could not accept invitation");
    } finally {
      setSubmitting(false);
    }
  }

  if (loadError) {
    return (
      <div className="login-page">
        <div className="login-card">
          <img src="/logo.png" alt="Belong" className="login-logo" />
          <h1>Invite unavailable</h1>
          <p className="subtitle">{loadError}</p>
          <Link to="/login" className="btn-primary">Go to sign in</Link>
        </div>
      </div>
    );
  }

  if (!info) {
    return (
      <div className="login-page">
        <div className="login-card">Loading invitation…</div>
      </div>
    );
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleSubmit}>
        <img src="/logo.png" alt="Belong" className="login-logo" />
        <h1>Join {info.organization_name}</h1>
        <p className="subtitle">
          Welcome, {info.name}. Choose a password to activate your <strong>{info.role}</strong> account ({info.email}).
        </p>
        {error && <p className="error">{error}</p>}
        <label>Password (min. 8 characters)</label>
        <input
          type="password"
          minLength={8}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <label>Confirm password</label>
        <input
          type="password"
          minLength={8}
          required
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={submitting}>
          {submitting ? "Activating…" : "Activate account"}
        </button>
      </form>
    </div>
  );
}
