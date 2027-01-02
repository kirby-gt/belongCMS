import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "qrcode";
import { api } from "../api";
import { useAuth } from "../AuthContext";
import { managesRecords } from "../roles";
import ContactLinks from "../components/ContactLinks";
import { useToast } from "../components/Toast";

interface Checkin {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  first_time: boolean | null;
  prayer_request: string | null;
  status: "new" | "converted" | "dismissed";
  converted_member_id: string | null;
  converted_member_name: string | null;
  checked_in_at: string;
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
}

export default function Visitors() {
  const { user, organization, refreshOrganization } = useAuth();
  const { notify } = useToast();
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [tab, setTab] = useState<"new" | "converted" | "dismissed">("new");
  const [checkins, setCheckins] = useState<Checkin[]>([]);
  const [newCount, setNewCount] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const token = organization?.public_intake_token ?? "";
  const enabled = organization?.public_intake_enabled ?? false;
  const checkinUrl = token ? `${window.location.origin}/welcome/${token}` : "";
  const orgName = organization?.name ?? "";

  const loadCheckins = useCallback(() => {
    api
      .getVisitorCheckins(tab)
      .then((res) => {
        setCheckins(res.data);
        setNewCount(res.new_count ?? 0);
      })
      .catch((err) => setError(err.message || "Failed to load check-ins"));
  }, [tab]);

  useEffect(() => {
    loadCheckins();
  }, [loadCheckins]);

  useEffect(() => {
    if (!checkinUrl) return;
    QRCode.toDataURL(checkinUrl, { width: 480, margin: 1 }).then(setQrDataUrl).catch(() => setQrDataUrl(""));
  }, [checkinUrl]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(checkinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  }

  function downloadQr() {
    if (!qrDataUrl) return;
    const a = document.createElement("a");
    a.href = qrDataUrl;
    a.download = `${orgName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "church"}-checkin-qr.png`;
    a.click();
  }

  function printQr() {
    if (!qrDataUrl) return;
    const w = window.open("", "_blank", "width=520,height=680");
    if (!w) return;
    w.document.write(
      `<!doctype html><html><head><title>${esc(orgName)} — Visitor check-in</title></head>` +
        `<body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;text-align:center;padding:48px">` +
        `<h2 style="margin:0 0 4px">${esc(orgName)}</h2>` +
        `<p style="margin:0 0 24px;color:#555">Scan with your phone camera to check in</p>` +
        `<img src="${qrDataUrl}" alt="QR code" style="width:340px;height:340px" />` +
        `<p style="font-size:12px;color:#777;margin-top:16px;word-break:break-all">${esc(checkinUrl)}</p>` +
        `</body></html>`
    );
    w.document.close();
    const img = w.document.querySelector("img");
    const doPrint = () => {
      w.focus();
      w.print();
    };
    if (!img || img.complete) doPrint();
    else img.addEventListener("load", doPrint, { once: true });
  }

  async function toggleEnabled() {
    setError("");
    try {
      await api.setIntakeEnabled(!enabled);
      await refreshOrganization();
      notify(enabled ? "Visitor intake paused" : "Visitor intake enabled", { tone: "info" });
    } catch (err: any) {
      setError(err.message || "Failed to update setting");
    }
  }

  async function rotate() {
    if (!window.confirm("Regenerate the link? Any QR codes or links you've already printed or shared will stop working.")) {
      return;
    }
    setError("");
    try {
      await api.rotateIntakeToken();
      await refreshOrganization();
      notify("Check-in link regenerated", { tone: "info" });
    } catch (err: any) {
      setError(err.message || "Failed to regenerate link");
    }
  }

  async function convert(c: Checkin) {
    setBusyId(c.id);
    setError("");
    try {
      const member = await api.convertVisitorCheckin(c.id);
      setCheckins((cs) => cs.filter((item) => item.id !== c.id));
      setNewCount((n) => Math.max(0, n - 1));
      notify(`${c.full_name} added as a Visitor`, { linkTo: `/members/${member.id}`, linkLabel: "View profile" });
    } catch (err: any) {
      setError(err.message || "Failed to add member");
    } finally {
      setBusyId(null);
    }
  }

  async function dismiss(id: string) {
    setBusyId(id);
    setError("");
    try {
      await api.dismissVisitorCheckin(id);
      setCheckins((cs) => cs.filter((c) => c.id !== id));
      setNewCount((n) => Math.max(0, n - 1));
      notify("Check-in dismissed", { tone: "info" });
    } catch (err: any) {
      setError(err.message || "Failed to dismiss");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>Visitors</h1>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="qr-panel">
        {qrDataUrl ? <img src={qrDataUrl} alt="Visitor check-in QR code" className="qr-code" /> : null}
        <div className="qr-panel-body">
          <h2 style={{ margin: "0 0 6px", fontSize: 16 }}>Visitor check-in code</h2>
          <p className="subtitle" style={{ margin: 0 }}>
            Print this and place it at the welcome desk. Visitors scan it, fill in their details, and appear in the
            list below with the date and time they checked in.
          </p>

          <div className="qr-link-row">
            <code>{checkinUrl}</code>
            <button type="button" className="link-btn" onClick={copyLink}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>

          <div className="qr-actions">
            <button type="button" onClick={downloadQr} disabled={!qrDataUrl}>
              Download PNG
            </button>
            <button type="button" onClick={printQr} disabled={!qrDataUrl}>
              Print
            </button>
            {managesRecords(user?.role) && (
              <>
                <button type="button" onClick={toggleEnabled}>
                  {enabled ? "Turn intake off" : "Turn intake on"}
                </button>
                <button type="button" className="danger" onClick={rotate}>
                  Regenerate link
                </button>
              </>
            )}
          </div>

          {!enabled && (
            <p className="subtitle" style={{ margin: "12px 0 0", color: "var(--danger)" }}>
              Intake is off — the form won't accept submissions until{" "}
              {managesRecords(user?.role) ? "you turn" : "an admin or secretary turns"} it back on.
            </p>
          )}
        </div>
      </div>

      <div className="page-header" style={{ marginBottom: 12 }}>
        <div className="admin-filters" style={{ margin: 0 }}>
          <button type="button" className={tab === "new" ? "active" : ""} onClick={() => setTab("new")}>
            Pending{newCount > 0 ? ` (${newCount})` : ""}
          </button>
          <button type="button" className={tab === "converted" ? "active" : ""} onClick={() => setTab("converted")}>
            Converted
          </button>
          <button type="button" className={tab === "dismissed" ? "active" : ""} onClick={() => setTab("dismissed")}>
            Dismissed
          </button>
        </div>
      </div>

      {checkins.length === 0 ? (
        <div className="checkin-empty">
          {tab === "new"
            ? "No visitor check-ins waiting for review."
            : tab === "converted"
              ? "No converted visitor check-ins yet."
              : "No dismissed visitor check-ins."}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Contact</th>
                <th>First time?</th>
                <th>Prayer request</th>
                <th>Checked in</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {checkins.map((c) => (
                <tr key={c.id}>
                  <td><strong>{c.full_name}</strong></td>
                  <td>
                    {c.phone || c.email ? (
                      <div className="contact-cell">
                        <div>
                          {c.phone && <div>{c.phone}</div>}
                          {c.email && <div>{c.email}</div>}
                        </div>
                        <ContactLinks phone={c.phone} email={c.email} name={c.full_name.split(" ")[0]} compact />
                      </div>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>{c.first_time == null ? "—" : c.first_time ? "Yes" : "No"}</td>
                  <td style={{ maxWidth: 260, whiteSpace: "normal" }}>{c.prayer_request || "—"}</td>
                  <td>{new Date(c.checked_in_at).toLocaleString()}</td>
                  <td>
                    {tab === "new" ? (
                      <div className="row-actions">
                        <button
                          type="button"
                          className="primary"
                          disabled={busyId === c.id}
                          onClick={() => convert(c)}
                        >
                          Add as member
                        </button>
                        <button type="button" disabled={busyId === c.id} onClick={() => dismiss(c.id)}>
                          Dismiss
                        </button>
                      </div>
                    ) : tab === "converted" && c.converted_member_id ? (
                      <Link to={`/members/${c.converted_member_id}`} className="link-btn">
                        View member
                      </Link>
                    ) : null}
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
