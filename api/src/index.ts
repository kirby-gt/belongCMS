import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { cors } from "hono/cors";
import { readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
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
import { teamRoutes } from "./routes/team.js";
import { givingRoutes } from "./routes/giving.js";
import { ledgerRoutes } from "./routes/ledger.js";
import { requireAuth, requireActiveOrg, requireSuperAdmin, type AuthUser } from "./auth.js";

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

// Authenticated, tenant-isolated member photo serving.
// Only logged-in users belonging to the same organization can read a photo.
const UPLOADS_ROOT = resolve("uploads");
const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
};

app.get("/uploads/:orgId/:fileName", requireAuth, async (c) => {
  const user = c.get("user") as AuthUser;
  const orgId = c.req.param("orgId") ?? "";
  const rawFileName = c.req.param("fileName") ?? "";
  const fileName = basename(rawFileName);

  if (orgId !== user.organization_id) {
    return c.json({ error: "Forbidden" }, 403);
  }

  const filePath = resolve(join(UPLOADS_ROOT, orgId, fileName));
  if (!filePath.startsWith(resolve(join(UPLOADS_ROOT, orgId)))) {
    return c.json({ error: "Forbidden" }, 403);
  }

  const ext = fileName.slice(fileName.lastIndexOf(".")).toLowerCase();
  const contentType = MIME_BY_EXT[ext] ?? "application/octet-stream";

  try {
    const bytes = await readFile(filePath);
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return c.json({ error: "Not found" }, 404);
  }
});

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

// Team management (admin-only, enforced in teamRoutes).
app.use("/team/*", requireAuth);
app.route("/team", teamRoutes);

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
app.use("/giving/*", requireAuth, requireActiveOrg);
app.use("/ledger/*", requireAuth, requireActiveOrg);

app.route("/members", memberRoutes);
app.route("/households", householdRoutes);
app.route("/ministries", ministryRoutes);
app.route("/attendance", attendanceRoutes);
app.route("/dashboard", dashboardRoutes);
app.route("/reports", reportRoutes);
app.route("/visitor-checkins", visitorCheckinRoutes);
app.route("/giving", givingRoutes);
app.route("/ledger", ledgerRoutes);

const port = Number(process.env.PORT) || 3001;
console.log(`API listening on port ${port}`);
serve({ fetch: app.fetch, port });
