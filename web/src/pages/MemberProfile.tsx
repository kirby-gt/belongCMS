import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { formatCurrency, formatDateOnly } from "../format";
import AuthImage from "../components/AuthImage";
import ContactLinks from "../components/ContactLinks";
import { useToast } from "../components/Toast";

interface ProfileData {
  id: string;
  full_name: string;
  photo_url: string | null;
  membership_status: string;
  date_of_birth: string | null;
  gender: string | null;
  marital_status: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  date_joined: string | null;
  baptism_date: string | null;
  occupation: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  household_id: string | null;
  household_name: string | null;
  is_head_of_household: boolean;
  ministries: { id: string; name: string }[];
  household_members: { id: string; full_name: string; membership_status: string; is_head_of_household: boolean; phone: string | null }[];
  recent_attendance: { service_id: string; service_date: string; service_type: string; name: string | null; present: boolean }[];
  status_history: { id: string; old_status: string | null; new_status: string; changed_at: string }[];
  notes: { id: string; author_name: string; body: string; created_at: string; can_delete: boolean }[];
  giving_summary: {
    total: number;
    count: number;
    recent: { id: string; received_on: string; category_name: string; amount: number; method: string; reference: string | null }[];
  } | null;
}

export default function MemberProfile() {
  const { id } = useParams();
  const { organization } = useAuth();
  const { notify } = useToast();
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [error, setError] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [savingNote, setSavingNote] = useState(false);

  const load = useCallback(() => {
    if (!id) return;
    setError("");
    api
      .getMemberProfile(id)
      .then(setProfile)
      .catch((err) => setError(err?.message || "Failed to load member profile"));
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  async function addNote(e: FormEvent) {
    e.preventDefault();
    if (!id || !noteBody.trim()) return;
    setSavingNote(true);
    try {
      const created = await api.addMemberNote(id, noteBody.trim());
      setProfile((p) => (p ? { ...p, notes: [created, ...p.notes] } : p));
      setNoteBody("");
      notify("Note added");
    } catch (err: any) {
      notify(err?.message || "Could not add note", { tone: "error" });
    } finally {
      setSavingNote(false);
    }
  }

  async function deleteNote(noteId: string) {
    if (!id) return;
    try {
      await api.deleteMemberNote(id, noteId);
      setProfile((p) => (p ? { ...p, notes: p.notes.filter((n) => n.id !== noteId) } : p));
      notify("Note removed", { tone: "info" });
    } catch (err: any) {
      notify(err?.message || "Could not delete note", { tone: "error" });
    }
  }

  if (error) {
    return (
      <div className="page">
        <Link to="/members" className="link-btn back-link">‹ All members</Link>
        <p className="error">{error}</p>
      </div>
    );
  }

  if (!profile) {
    return <div className="page">Loading profile…</div>;
  }

  const initials = profile.full_name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const currency = organization?.currency || "GYD";

  return (
    <div className="page">
      <Link to="/members" className="link-btn back-link">‹ All members</Link>

      <div className="profile-header">
        <div className="profile-identity">
          {profile.photo_url ? (
            <AuthImage
              src={profile.photo_url}
              alt={profile.full_name}
              className="profile-avatar-img"
              fallback={<div className="profile-avatar-fallback">{initials}</div>}
            />
          ) : (
            <div className="profile-avatar-fallback">{initials}</div>
          )}
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <h1>{profile.full_name}</h1>
              <span className={`badge badge-${profile.membership_status.replace(" ", "-").toLowerCase()}`}>
                {profile.membership_status}
              </span>
            </div>
            <p className="subtitle" style={{ margin: "4px 0 10px" }}>
              {profile.household_name ? `${profile.household_name}` : "No household assigned"}
              {profile.is_head_of_household ? " · Head of household" : ""}
              {profile.date_joined ? ` · Joined ${formatDateOnly(profile.date_joined)}` : ""}
            </p>
            <ContactLinks phone={profile.phone} email={profile.email} name={profile.full_name.split(" ")[0]} />
          </div>
        </div>
        <div className="header-actions">
          <Link to={`/members/${profile.id}/edit`} className="btn-primary">
            Edit member
          </Link>
        </div>
      </div>

      <div className="profile-grid">
        <div className="chart-card">
          <h2>Details</h2>
          <dl className="detail-list">
            <div><dt>Phone</dt><dd>{profile.phone || "—"}</dd></div>
            <div><dt>Email</dt><dd>{profile.email || "—"}</dd></div>
            <div><dt>Address</dt><dd>{profile.address || "—"}</dd></div>
            <div><dt>Date of birth</dt><dd>{formatDateOnly(profile.date_of_birth)}</dd></div>
            <div><dt>Baptism date</dt><dd>{formatDateOnly(profile.baptism_date)}</dd></div>
            <div><dt>Gender</dt><dd>{profile.gender || "—"}</dd></div>
            <div><dt>Marital status</dt><dd>{profile.marital_status || "—"}</dd></div>
            <div><dt>Occupation</dt><dd>{profile.occupation || "—"}</dd></div>
            <div>
              <dt>Emergency contact</dt>
              <dd>
                {profile.emergency_contact_name || profile.emergency_contact_phone
                  ? `${profile.emergency_contact_name || ""}${profile.emergency_contact_phone ? ` (${profile.emergency_contact_phone})` : ""}`
                  : "—"}
              </dd>
            </div>
          </dl>

          <h3 style={{ fontSize: 14, margin: "18px 0 8px" }}>Ministries</h3>
          {profile.ministries.length === 0 ? (
            <p className="subtitle" style={{ margin: 0 }}>Not assigned to any ministries yet.</p>
          ) : (
            <div className="tag-row">
              {profile.ministries.map((mi) => (
                <span key={mi.id} className="badge badge-member">{mi.name}</span>
              ))}
            </div>
          )}
        </div>

        <div className="profile-side">
          {profile.household_name && (
            <div className="chart-card">
              <h2>Household · {profile.household_name}</h2>
              {profile.household_members.length === 0 ? (
                <p className="subtitle" style={{ margin: 0 }}>No other members in this household.</p>
              ) : (
                <ul className="birthday-list">
                  {profile.household_members.map((hm) => (
                    <li key={hm.id} className="birthday-row">
                      <Link to={`/members/${hm.id}`} className="birthday-name">
                        {hm.full_name}
                        {hm.is_head_of_household ? " (Head)" : ""}
                      </Link>
                      <span className="birthday-meta">{hm.membership_status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="chart-card">
            <h2>Recent attendance</h2>
            {profile.recent_attendance.length === 0 ? (
              <p className="subtitle" style={{ margin: 0 }}>No attendance recorded yet.</p>
            ) : (
              <ul className="birthday-list">
                {profile.recent_attendance.map((a) => (
                  <li key={a.service_id} className="birthday-row">
                    <span>
                      {formatDateOnly(a.service_date)} · {a.name || a.service_type}
                    </span>
                    <span className={`badge ${a.present ? "badge-active" : "badge-inactive"}`}>
                      {a.present ? "Present" : "Absent"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {profile.giving_summary && (
            <div className="chart-card">
              <div className="chart-card-header">
                <div>
                  <h2>Giving</h2>
                  <p className="chart-card-subtitle">
                    {formatCurrency(profile.giving_summary.total, currency)} across {profile.giving_summary.count} contribution{profile.giving_summary.count === 1 ? "" : "s"}
                  </p>
                </div>
                <Link to={`/giving/statement/${profile.id}`} className="link-btn">
                  Statement
                </Link>
              </div>
              {profile.giving_summary.recent.length === 0 ? (
                <p className="subtitle" style={{ margin: 0 }}>No contributions recorded for this member.</p>
              ) : (
                <ul className="birthday-list">
                  {profile.giving_summary.recent.map((g) => (
                    <li key={g.id} className="birthday-row">
                      <span>{formatDateOnly(g.received_on)} · {g.category_name}</span>
                      <strong>{formatCurrency(g.amount, currency)}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="profile-grid" style={{ marginTop: 18 }}>
        <div className="chart-card">
          <h2>Pastoral follow-up notes</h2>
          <form onSubmit={addNote} className="note-form">
            <textarea
              rows={2}
              placeholder="Add a care note (e.g. Called to check in, traveling this Sunday)…"
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
            />
            <button type="submit" className="btn-primary" disabled={savingNote || !noteBody.trim()}>
              {savingNote ? "Saving…" : "Add note"}
            </button>
          </form>
          {profile.notes.length === 0 ? (
            <p className="subtitle" style={{ margin: "12px 0 0" }}>No notes yet.</p>
          ) : (
            <ul className="notes-list">
              {profile.notes.map((n) => (
                <li key={n.id} className="note-item">
                  <div className="note-meta">
                    <strong>{n.author_name}</strong> · {new Date(n.created_at).toLocaleString()}
                    {n.can_delete && (
                      <button type="button" className="link-btn danger-link" onClick={() => deleteNote(n.id)}>
                        Delete
                      </button>
                    )}
                  </div>
                  <p>{n.body}</p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="chart-card">
          <h2>Status history</h2>
          {profile.status_history.length === 0 ? (
            <p className="subtitle" style={{ margin: 0 }}>No status history recorded.</p>
          ) : (
            <ul className="birthday-list">
              {profile.status_history.map((h) => (
                <li key={h.id} className="birthday-row">
                  <span>
                    {h.old_status ? `${h.old_status} → ${h.new_status}` : `Enrolled as ${h.new_status}`}
                  </span>
                  <span className="birthday-meta">{new Date(h.changed_at).toLocaleDateString()}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
