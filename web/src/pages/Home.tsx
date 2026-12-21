import { Navigate, Link } from "react-router-dom";
import { useAuth } from "../AuthContext";
import ThemeToggle from "../components/ThemeToggle";
import "./Home.css";

const FEATURES = [
  ["Members & families", "Find contact details, family connections, ministries and pastoral notes in one place.",
    "M15 21v-2a6 6 0 0 0-12 0v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 4a3 3 0 0 1 0 6m0 4q5 1 5 7"],
  ["Visitor check-in", "Guests scan a QR code to share their details and prayer requests. Your team gets a list for follow-up.",
    "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h4v4M14 20v1M21 14v1"],
  ["Attendance & follow-up", "See who missed recent services and reach out by phone or WhatsApp directly from the absentee report.",
    "M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M8 15l3 3 5-5"],
  ["Giving & finances", "Record tithes and offerings, print giving statements and track income and expenses in the church ledger.",
    "M3 21h18M5 17V9m7 8V3m7 14v-6"],
  ["Team access", "Invite staff and ministry leaders. Only admins and treasurers can see financial records.",
    "M12 2l9 4v5q0 7-9 11-9-4-9-11V6zM8 12l3 3 5-6"],
  ["Imports & reports", "Import your member list from a CSV file. Print directories and review membership growth over time.",
    "M5 3h9l5 5v13H5zM14 3v6h5M9 13h6M9 17h6"],
];

function SundayPreview() {
  return (
    <section className="sunday-preview" aria-label="Sample church dashboard">
      <div className="preview-heading">
        <span className="home-label">Sample dashboard</span>
        <h2>Sunday overview</h2>
        <svg viewBox="0 0 300 130" aria-hidden="true">
          <circle cx="192" cy="57" r="40" fill="#efc479" />
          <path fill="#a9c2a5" d="M0 130Q60 68 157 87T300 51V130Z"/>
          <path fill="#729783" d="M0 130Q70 121 142 94T300 91V130Z"/>
          <path fill="#fff9e7" d="M179 105V70l14-16 14 16v35zm28-27h38v28h-38z"/>
          <path fill="#204d50" d="M175 73l18-24 18 24h-5l-13-16-13 16zm31 5h45l-15-18h-38zM188 105V89a5 5 0 0 1 10 0v16z"/>
          <path stroke="#204d50" strokeWidth="3" d="M193 34v19m-7-12h14m22 42v9m10-9v9"/>
          <path fill="#38665c" d="M41 130Q94 90 188 100T300 88V130Z"/>
          <path fill="#214c48" d="M70 130Q191 127 300 91v39zm80-25q-12-4 0-43 13 41 0 43m13 0q-10-3 0-30 10 29 0 30m104 6q-16 0 0-55 16 55 0 55"/>
          <path fill="none" stroke="#38665c" strokeWidth="2" d="M81 48q5-1 9 4 3-5 9-5m6-13q6 0 9 4 4-5 9-5"/>
        </svg>
      </div>
      <dl>
        <div><dt>Members</dt><dd>412</dd></div>
        <div><dt>Attended</dt><dd>284</dd></div>
        <div><dt>Visitors</dt><dd>9</dd></div>
      </dl>
      <div className="preview-chart">
        <strong>Sunday attendance</strong><span>Last 8 weeks</span>
        <div className="preview-bars" aria-hidden="true">
          {[195, 232, 211, 253, 239, 269, 251, 284].map(n =>
            <i key={n} style={{ height: `${n / 3}%` }} />
          )}
        </div>
      </div>
    </section>
  );
}

export default function Home() {
  const { user } = useAuth();
  if (user) return <Navigate to="/dashboard" replace />;

  return (
    <div className="home-page">
      <nav className="home-nav">
        <span className="brand"><img src="/logo.png" alt="" className="brand-mark" />Belong</span>
        <div className="spacer" />
        <a href="#features">Features</a>
        <a href="#pricing">Pricing</a>
        <ThemeToggle />
        <Link to="/login" className="home-login">Sign in</Link>
      </nav>
      <main>
        <header className="home-hero">
          <div>
            <span className="home-label">Church management software</span>
            <h1>Know your people.<br /><em>Stay connected.</em></h1>
            <p>Welcome visitors, track attendance and manage giving in one place. See who’s been away and who needs a call this week.</p>
            <div className="home-actions">
              <Link to="/signup" className="btn-primary">Start your 30-day free trial <span aria-hidden="true">→</span></Link>
              <a href="#features">Explore features ↓</a>
            </div>
            <div className="home-terms">No card required. Then <a href="#pricing">GYD $5,000/month</a>.</div>
          </div>
          <SundayPreview />
        </header>
        <section id="features" className="home-features">
          <h2>How Belong helps your church</h2>
          <div>
            {FEATURES.map(([title, description, path]) => (
              <article key={title}>
                <h3>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d={path} />
                  </svg>
                  {title}
                </h3>
                <p>{description}</p>
              </article>
            ))}
          </div>
        </section>
        <section id="pricing" className="home-pricing">
          <div>
            <span className="home-label">One plan for your whole church</span>
            <h2>GYD $5,000 <small>/ month</small></h2>
            <p>Try every feature free for 30 days. No card required.</p>
            <Link to="/signup" className="btn-primary">Start your free trial →</Link>
          </div>
          <ul>
            <li>Unlimited members, households and ministries</li>
            <li>All reports, team roles and financial tools included</li>
            <li>Free help importing your first spreadsheet</li>
            <li>Pay monthly with MMG mobile money</li>
          </ul>
        </section>
      </main>
      <footer className="home-footer">
        <span>© {new Date().getFullYear()} Belong</span>
        <Link to="/login">Sign in</Link>
        <Link to="/signup">Start a free trial</Link>
        <span>Developed by <a href="https://cyberworksgy.com" target="_blank" rel="noopener noreferrer">CyberWorks</a> · 2026</span>
      </footer>
    </div>
  );
}
