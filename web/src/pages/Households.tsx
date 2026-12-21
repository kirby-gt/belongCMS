import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useToast } from "../components/Toast";

interface Household {
  id: string;
  name: string;
  address: string | null;
  member_count: number;
}

interface HouseholdMember {
  id: string;
  full_name: string;
  membership_status: string;
  is_head_of_household: boolean;
  phone: string | null;
}

export default function Households() {
  const { notify } = useToast();
  const [households, setHouseholds] = useState<Household[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [selected, setSelected] = useState<Household | null>(null);
  const [members, setMembers] = useState<HouseholdMember[]>([]);
  const [editName, setEditName] = useState("");
  const [editAddress, setEditAddress] = useState("");

  function load() {
    setLoading(true);
    api
      .getHouseholds()
      .then(setHouseholds)
      .catch((err) => setError(err.message || "Failed to load households"))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  async function selectHousehold(h: Household) {
    setSelected(h);
    setEditName(h.name);
    setEditAddress(h.address || "");
    const list = await api.getHouseholdMembers(h.id).catch(() => []);
    setMembers(list);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError("");
    try {
      await api.createHousehold({ name: name.trim(), address: address.trim() || undefined });
      setName("");
      setAddress("");
      notify("Household added");
      load();
    } catch (err: any) {
      setError(err.message || "Failed to add household");
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdate(e: FormEvent) {
    e.preventDefault();
    if (!selected || !editName.trim()) return;
    try {
      const updated = await api.updateHousehold(selected.id, {
        name: editName.trim(),
        address: editAddress.trim() || null,
      });
      setSelected({ ...selected, ...updated });
      notify("Household updated");
      load();
    } catch (err: any) {
      setError(err.message || "Failed to update household");
    }
  }

  async function handleDelete(h: Household) {
    if (!window.confirm(`Delete "${h.name}"? Members in this household won't be deleted.`)) return;
    try {
      await api.deleteHousehold(h.id);
      if (selected?.id === h.id) setSelected(null);
      notify("Household deleted", { tone: "info" });
      load();
    } catch (err: any) {
      setError(err.message || "Failed to delete household");
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>Households</h1>
      </div>

      {error && <p className="error">{error}</p>}

      <form className="inline-form" onSubmit={handleSubmit}>
        <input
          type="text"
          placeholder="Household name (e.g. Adams family)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          type="text"
          placeholder="Address (optional)"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <button type="submit" className="btn-primary" disabled={saving || !name.trim()}>
          {saving ? "Adding…" : "Add household"}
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
            <input value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Household name" />
            <input value={editAddress} onChange={(e) => setEditAddress(e.target.value)} placeholder="Address" />
            <button type="submit" className="btn-primary">Save</button>
            <button type="button" className="danger-outline" onClick={() => handleDelete(selected)}>
              Delete
            </button>
          </form>
          {members.length === 0 ? (
            <p className="subtitle" style={{ margin: 0 }}>No members in this household yet.</p>
          ) : (
            <ul className="birthday-list">
              {members.map((m) => (
                <li key={m.id} className="birthday-row">
                  <Link to={`/members/${m.id}`} className="birthday-name">
                    {m.full_name}{m.is_head_of_household ? " (Head)" : ""}
                  </Link>
                  <span className="birthday-meta">{m.membership_status}{m.phone ? ` · ${m.phone}` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {loading ? (
        <p>Loading…</p>
      ) : households.length === 0 ? (
        <div className="checkin-empty">No households yet. Add one above.</div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Address</th>
                <th>Members</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {households.map((h) => (
                <tr key={h.id} className="clickable-row" onClick={() => selectHousehold(h)}>
                  <td><strong>{h.name}</strong></td>
                  <td>{h.address || "—"}</td>
                  <td>{h.member_count}</td>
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
