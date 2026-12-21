import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { cors } from "hono/cors";
import { authRoutes } from "./routes/auth.js";
import { publicRoutes } from "./routes/public.js";
import { memberRoutes } from "./routes/members.js";
import { householdRoutes } from "./routes/households.js";
import { ministryRoutes } from "./routes/ministries.js";
import { attendanceRoutes } from "./routes/attendance.js";
import { organizationRoutes } from "./routes/organizations.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { reportRoutes } from "./routes/reports.js";
import { visitorCheckinRoutes } from "./routes/visitor-checkins.js";
import { adminRoutes } from "./routes/admin.js";
import { requireAuth, requireActiveOrg, requireSuperAdmin } from "./auth.js";

const app = new Hono();

// Deployed behind nginx the app is single-origin, so no CORS headers are needed
// and none are sent. CORS_ORIGINS (comma-separated) is only for running the Vite
// dev server against the API on a different port.
const corsOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
if (corsOrigins.length) {
  app.use("*", cors({ origin: corsOrigins }));
}

// Stop browsers from sniffing an upload into something executable (HTML/SVG).
app.use("/uploads/*", async (c, next) => {
  await next();
  c.res.headers.set("X-Content-Type-Options", "nosniff");
});
app.use("/uploads/*", serveStatic({ root: "./" }));

// The release version, read once from api/package.json, so you can check which
// build a server is running.
const { version } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { version: string };

app.get("/health", (c) => c.json({ ok: true, version }));

app.route("/auth", authRoutes);
// Unauthenticated visitor self-check-in (QR code intake).
app.route("/public", publicRoutes);

// Requires a logged-in user, but not an active subscription (so a trial-expired
// or pending-review org can still view/manage its own billing status)
app.use("/organizations/*", requireAuth);
app.route("/organizations", organizationRoutes);

// Platform-operator tier: cross-tenant, no active-subscription requirement.
app.use("/admin/*", requireAuth, requireSuperAdmin);
app.route("/admin", adminRoutes);

// Everything below requires a logged-in user with an active trial or subscription
app.use("/members/*", requireAuth, requireActiveOrg);
app.use("/households/*", requireAuth, requireActiveOrg);
app.use("/ministries/*", requireAuth, requireActiveOrg);
app.use("/attendance/*", requireAuth, requireActiveOrg);
app.use("/dashboard/*", requireAuth, requireActiveOrg);
app.use("/reports/*", requireAuth, requireActiveOrg);
app.use("/visitor-checkins/*", requireAuth, requireActiveOrg);

app.route("/members", memberRoutes);
app.route("/households", householdRoutes);
app.route("/ministries", ministryRoutes);
app.route("/attendance", attendanceRoutes);
app.route("/dashboard", dashboardRoutes);
app.route("/reports", reportRoutes);
app.route("/visitor-checkins", visitorCheckinRoutes);

const port = Number(process.env.PORT) || 3001;
console.log(`API listening on port ${port}`);
serve({ fetch: app.fetch, port });
