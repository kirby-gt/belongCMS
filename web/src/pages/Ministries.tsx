import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useToast } from "../components/Toast";

interface Ministry {
  id: string;
  name: string;
  member_count: number;
}

interface MinistryMember {
  id: string;
  full_name: string;
  membership_status: string;
  phone: string | null;
}

export default function Ministries() {
  const { notify } = useToast();
  const [ministries, setMinistries] = useState<Ministry[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [selected, setSelected] = useState<Ministry | null>(null);
  const [members, setMembers] = useState<MinistryMember[]>([]);
  const [editName, setEditName] = useState("");

  function load() {
    setLoading(true);
    api
      .getMinistries()
      .then(setMinistries)
      .catch((err) => setError(err.message || "Failed to load ministries"))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  async function selectMinistry(m: Ministry) {
    setSelected(m);
    setEditName(m.name);
    const list = await api.getMinistryMembers(m.id).catch(() => []);
    setMembers(list);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError("");
    try {
      await api.createMinistry({ name: name.trim() });
      setName("");
      notify("Ministry added");
      load();
    } catch (err: any) {
      setError(err.message || "Failed to add ministry");
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdate(e: FormEvent) {
    e.preventDefault();
    if (!selected || !editName.trim()) return;
    try {
      const updated = await api.updateMinistry(selected.id, { name: editName.trim() });
      setSelected({ ...selected, ...updated });
      notify("Ministry renamed");
      load();
    } catch (err: any) {
      setError(err.message || "Failed to rename ministry");
    }
  }

  async function handleDelete(m: Ministry) {
    if (!window.confirm(`Delete "${m.name}"? Members won't be deleted, only unassigned from this ministry.`)) return;
    try {
      await api.deleteMinistry(m.id);
      if (selected?.id === m.id) setSelected(null);
      notify("Ministry deleted", { tone: "info" });
      load();
    } catch (err: any) {
      setError(err.message || "Failed to delete ministry");
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>Ministries</h1>
      </div>

      {error && <p className="error">{error}</p>}

      <form className="inline-form" onSubmit={handleSubmit}>
        <input
          type="text"
          placeholder="New ministry or department name (e.g. Choir)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={saving || !name.trim()}>
          {saving ? "Adding…" : "Add ministry"}
        </button>
      </form>

      {selected && (
        <div className="detail-drawer">
          <div className="page-header" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>{selected.name}</h2>
            <button type="button" className="link-btn" onClick={() => setSelected(null)}>
              Close
            </button>
          </div>
          <form className="inline-form" onSubmit={handleUpdate}>
            <input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Ministry name" />
            <button type="submit" className="btn-primary">Rename</button>
            <button type="button" className="danger-outline" onClick={() => handleDelete(selected)}>
              Delete
            </button>
          </form>
          {members.length === 0 ? (
            <p className="subtitle" style={{ margin: 0 }}>No members assigned to this ministry yet.</p>
          ) : (
            <ul className="birthday-list">
              {members.map((m) => (
                <li key={m.id} className="birthday-row">
                  <Link to={`/members/${m.id}`} className="birthday-name">{m.full_name}</Link>
                  <span className="birthday-meta">{m.membership_status}{m.phone ? ` · ${m.phone}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {loading ? (
        <p>Loading…</p>
      ) : ministries.length === 0 ? (
        <div className="checkin-empty">No ministries yet. Add one above.</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Members</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {ministries.map((m) => (
                <tr key={m.id} className="clickable-row" onClick={() => selectMinistry(m)}>
                  <td><strong>{m.name}</strong></td>
                  <td>{m.member_count}</td>
                  <td className="row-chevron">›</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
