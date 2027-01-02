import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { useToast } from "../components/Toast";

interface TeamUser {
  id: string;
  name: string;
  email: string;
  role: "admin" | "staff" | "leader" | "treasurer";
  created_at: string;
}

interface TeamInvite {
  id: string;
  name: string;
  email: string;
  role: "staff" | "leader" | "treasurer";
  expires_at: string;
  created_at: string;
}

const ROLE_LABELS: Record<string, string> = {
  admin: "Admin (full access)",
  treasurer: "Treasurer (members + giving & ledger)",
  staff: "Staff (members, attendance, visitors)",
  leader: "Leader (ministry view)",
};

export default function Team() {
  const { user } = useAuth();
  const { notify } = useToast();
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [invites, setInvites] = useState<TeamInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"staff" | "leader" | "treasurer">("staff");
  const [inviting, setInviting] = useState(false);
  const [lastInviteUrl, setLastInviteUrl] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    setError("");
    api
      .getTeam()
      .then((res) => {
        setUsers(res.users);
        setInvites(res.invites);
      })
      .catch((err) => setError(err?.message || "Failed to load team"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function sendInvite(e: FormEvent) {
    e.preventDefault();
    setError("");
    setLastInviteUrl("");
    setInviting(true);
    try {
      const res = await api.createTeamInvite({ name: name.trim(), email: email.trim(), role });
      setName("");
      setEmail("");
      if (res.invite_url) setLastInviteUrl(res.invite_url);
      notify(res.invite_url ? "Invite created, but not emailed. Copy the link and send it to them." : "Invitation emailed");
      load();
    } catch (err: any) {
      setError(err?.message || "Could not send invite");
    } finally {
      setInviting(false);
    }
  }

  async function revokeInvite(id: string) {
    try {
      await api.revokeTeamInvite(id);
      notify("Invite revoked", { tone: "info" });
      load();
    } catch (err: any) {
      setError(err?.message || "Could not revoke invite");
    }
  }

  async function changeRole(id: string, nextRole: "staff" | "leader" | "treasurer") {
    try {
      await api.updateTeamUserRole(id, nextRole);
      notify("Role updated");
      load();
    } catch (err: any) {
      setError(err?.message || "Could not update role");
    }
  }

  async function removeUser(u: TeamUser) {
    if (!window.confirm(`Remove ${u.name} (${u.email}) from your church?`)) return;
    try {
      await api.removeTeamUser(u.id);
      notify(`${u.name} removed`, { tone: "info" });
      load();
    } catch (err: any) {
      setError(err?.message || "Could not remove user");
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>Team &amp; roles</h1>
      </div>

      <p className="subtitle" style={{ marginTop: -8, marginBottom: 20 }}>
        Invite staff, ministry leaders, or your treasurer. Only <strong>Admin</strong> and <strong>Treasurer</strong>{" "}
        accounts can see giving and ledger records — enforced on the server.
      </p>

      {error && <p className="error">{error}</p>}

      <div className="chart-card" style={{ marginBottom: 24 }}>
        <h2>Invite a team member</h2>
        <form className="inline-form" onSubmit={sendInvite} style={{ marginTop: 12 }}>
          <input placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} required />
          <input type="email" placeholder="Email address" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <select value={role} onChange={(e) => setRole(e.target.value as any)}>
            <option value="staff">Staff</option>
            <option value="treasurer">Treasurer</option>
            <option value="leader">Leader</option>
          </select>
          <button type="submit" className="btn-primary" disabled={inviting}>
            {inviting ? "Sending…" : "Send invite"}
          </button>
        </form>
        {lastInviteUrl && (
          <div className="qr-link-row" style={{ marginTop: 12 }}>
            <code>{lastInviteUrl}</code>
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                navigator.clipboard.writeText(lastInviteUrl).catch(() => {});
                notify("Invite link copied");
              }}
            >
              Copy link
            </button>
          </div>
        )}
      </div>

      <h2 style={{ fontSize: 16, marginBottom: 10 }}>Active users</h2>
      {loading ? (
        <p>Loading…</p>
      ) : (
        <div className="table-wrap" style={{ marginBottom: 24 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <strong>{u.name}</strong>
                    {u.id === user?.id && <span className="badge badge-member" style={{ marginLeft: 8 }}>You</span>}
                  </td>
                  <td>{u.email}</td>
                  <td>
                    {u.role === "admin" ? (
                      <span className="badge badge-active">{ROLE_LABELS.admin}</span>
                    ) : (
                      <select
                        value={u.role}
                        onChange={(e) => changeRole(u.id, e.target.value as any)}
                        style={{ minWidth: 130, maxWidth: 240 }}
                      >
                        <option value="staff">Staff</option>
                        <option value="treasurer">Treasurer</option>
                        <option value="leader">Leader</option>
                      </select>
                    )}
                  </td>
                  <td>
                    {u.role !== "admin" && (
                      <button type="button" className="link-btn danger-link" onClick={() => removeUser(u)}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 style={{ fontSize: 16, marginBottom: 10 }}>Pending invitations</h2>
      {invites.length === 0 ? (
        <div className="checkin-empty">No pending invitations.</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Expires</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {invites.map((inv) => (
                <tr key={inv.id}>
                  <td><strong>{inv.name}</strong></td>
                  <td>{inv.email}</td>
                  <td><span className="badge badge-inactive">{inv.role}</span></td>
                  <td>{new Date(inv.expires_at).toLocaleDateString()}</td>
                  <td>
                    <button type="button" className="link-btn danger-link" onClick={() => revokeInvite(inv.id)}>
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
