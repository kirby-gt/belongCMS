import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { formatDateOnly } from "../format";
import AuthImage from "../components/AuthImage";
import ContactLinks from "../components/ContactLinks";

function memberInitials(name: string | undefined) {
  return (name || "")
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export default function MembersList() {
  const [members, setMembers] = useState<any[]>([]);
  const [ministries, setMinistries] = useState<{ id: string; name: string }[]>([]);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [ministryId, setMinistryId] = useState("");
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const pageSize = 25;

  useEffect(() => {
    api.getMinistries().then(setMinistries).catch(() => {});
  }, []);

  // Debounce search so typing doesn't fire a query per keystroke.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setPage(1);
      setSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const params: Record<string, string> = { page: String(page), page_size: String(pageSize) };
    if (search) params.search = search;
    if (status) params.status = status;
    if (ministryId) params.ministry_id = ministryId;
    api
      .getMembers(params)
      .then((res) => {
        if (!active) return;
        setMembers(res.data);
        setTotal(res.total);
      })
      .catch((err) => {
        if (active) setError(err?.message || "Failed to load members");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, status, ministryId, page]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="page">
      <div className="page-header">
        <h1>Members</h1>
        <div className="header-actions">
          <Link to="/members/import" className="btn-secondary">
            Import CSV
          </Link>
          <Link to="/members/new" className="btn-primary">
            Add member
          </Link>
        </div>
      </div>

      <div className="filters">
        <input
          type="text"
          placeholder="Search by name, phone, or email"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <select
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">All statuses</option>
          <option>Visitor</option>
          <option>New convert</option>
          <option>Member</option>
          <option>Inactive</option>
        </select>
        <select
          value={ministryId}
          onChange={(e) => {
            setPage(1);
            setMinistryId(e.target.value);
          }}
        >
          <option value="">All ministries</option>
          {ministries.map((mi) => (
            <option key={mi.id} value={mi.id}>
              {mi.name}
            </option>
          ))}
        </select>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Household</th>
              <th>Status</th>
              <th>Contact</th>
              <th>Date joined</th>
            </tr>
          </thead>
          <tbody>
            {loading && members.length === 0 && (
              <tr>
                <td colSpan={5} className="table-empty">
                  Loading members…
                </td>
              </tr>
            )}
            {!loading && members.length === 0 && (
              <tr>
                <td colSpan={5} className="table-empty">
                  {search || status || ministryId ? (
                    "No members match your filters."
                  ) : (
                    <>
                      No members yet. <Link to="/members/new">Add your first member</Link> or{" "}
                      <Link to="/members/import">import a CSV</Link>.
                    </>
                  )}
                </td>
              </tr>
            )}
            {members.map((m) => (
              <tr key={m.id}>
                <td>
                  <Link to={`/members/${m.id}`} style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    {m.photo_url ? (
                      <AuthImage
                        src={m.photo_url}
                        alt={m.full_name}
                        style={{ width: 32, height: 32, objectFit: "cover" }}
                        fallback={<span className="name-avatar">{memberInitials(m.full_name)}</span>}
                      />
                    ) : (
                      <span className="name-avatar">{memberInitials(m.full_name)}</span>
                    )}
                    <span>{m.full_name}</span>
                  </Link>
                </td>
                <td>{m.household_name || "—"}</td>
                <td>
                  <span className={`badge badge-${m.membership_status.replace(" ", "-").toLowerCase()}`}>
                    {m.membership_status}
                  </span>
                </td>
                <td>
                  {m.phone || m.email ? (
                    <div className="contact-cell">
                      <span>{m.phone || m.email}</span>
                      <ContactLinks phone={m.phone} email={m.email} name={m.full_name?.split(" ")[0]} compact />
                    </div>
                  ) : (
                    "—"
                  )}
                </td>
                <td>{formatDateOnly(m.date_joined)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="pagination">
        <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
          ‹ Previous
        </button>
        <span>
          Page {page} of {totalPages} ({total} member{total === 1 ? "" : "s"})
        </span>
        <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
          Next ›
        </button>
      </div>
    </div>
  );
}
