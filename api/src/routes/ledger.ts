import { Hono } from "hono";
import { z } from "zod";
import { query } from "../db.js";
import { requireRole, type AuthUser } from "../auth.js";

export const ledgerRoutes = new Hono();

// Financial ledger restricted to admin and treasurer — enforced server-side.
ledgerRoutes.use("*", requireRole("admin", "treasurer"));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fyRange(startYear: number, startMonth: number) {
  const start = `${startYear}-${String(startMonth).padStart(2, "0")}-01`;
  const endMonth = startMonth === 1 ? 12 : startMonth - 1;
  const endYear = startMonth === 1 ? startYear : startYear + 1;
  const lastDay = new Date(endYear, endMonth, 0).getDate();
  const end = `${endYear}-${String(endMonth).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const label = startMonth === 1 ? `${startYear}` : `${startYear}-${String(startYear + 1).slice(-2)}`;
  const months: { key: string; label: string }[] = [];
  for (let i = 0; i < 12; i++) {
    const mIdx = (startMonth - 1 + i) % 12;
    const y = startYear + Math.floor((startMonth - 1 + i) / 12);
    months.push({
      key: `${y}-${String(mIdx + 1).padStart(2, "0")}`,
      label: `${MONTH_NAMES[mIdx]} ${y}`,
    });
  }
  return { start, end, label, months };
}

function defaultStartYear(startMonth: number) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  return m >= startMonth ? y : y - 1;
}

async function getUserName(userId: string): Promise<string> {
  const rows = await query<{ name: string }>("select name from users where id = $1", [userId]);
  return rows[0]?.name || "Unknown";
}

async function getOrgStartMonth(orgId: string): Promise<number> {
  const rows = await query<{ fiscal_year_start_month: number }>(
    "select fiscal_year_start_month from organizations where id = $1",
    [orgId]
  );
  return rows[0]?.fiscal_year_start_month ?? 9;
}

// GET /ledger?year=2026&month=YYYY-MM&type=income|expense&include_voided=true
ledgerRoutes.get("/", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const startMonth = await getOrgStartMonth(orgId);
  const yearParam = parseInt(c.req.query("year") || "", 10);
  const startYear = Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= 2100
    ? yearParam
    : defaultStartYear(startMonth);

  const range = fyRange(startYear, startMonth);
  const monthFilter = c.req.query("month") || "";
  const typeFilter = c.req.query("type") || "";
  const includeVoided = c.req.query("include_voided") === "true";

  const [yearRows, prevYearRows, allEntries] = await Promise.all([
    query<{ opening_balance: string; bank_balance: string | null }>(
      "select opening_balance::numeric(12,2), bank_balance::numeric(12,2) from ledger_years where organization_id = $1 and start_year = $2",
      [orgId, startYear]
    ),
    query<{ opening_balance: string; start_year: number }>(
      "select opening_balance, start_year from ledger_years where organization_id = $1 and start_year < $2 order by start_year desc limit 1",
      [orgId, startYear]
    ),
    query<{
      source: "giving" | "manual";
      id: string;
      entry_date: string;
      entry_type: "income" | "expense";
      category: string;
      details: string | null;
      amount: string;
      reference: string | null;
      recorded_by_name: string | null;
      created_at: string;
      voided_at: string | null;
      voided_by_name: string | null;
      void_reason: string | null;
    }>(
      `select id, to_char(entry_date, 'YYYY-MM-DD') as entry_date, entry_type, category, details,
         source, giving_category_id, amount, reference, recorded_by_name, created_at,
         voided_at, voided_by_name, void_reason
       from ledger_activity
       where organization_id = $1 and entry_date >= $2::date and entry_date <= $3::date
       order by entry_date desc, created_at desc`,
      [orgId, range.start, range.end]
    ),
  ]);

  // Carry activity forward even when a year has no saved reconciliation.
  const cents = (value: string | number) => Math.round(Number(value) * 100);
  let opening = cents(yearRows[0]?.opening_balance ?? prevYearRows[0]?.opening_balance ?? 0);
  let carriedForward = false;
  if (!yearRows[0]) {
    const since = prevYearRows[0] ? fyRange(prevYearRows[0].start_year, startMonth).start : null;
    const [prior] = await query(
      `select sum(case when entry_type='income' then amount else -amount end) as net
       from ledger_activity where organization_id=$1 and voided_at is null
         and ($2::date is null or entry_date >= $2::date) and entry_date < $3::date`,
      [orgId, since, range.start]
    );
    opening += cents(prior.net ?? 0);
    carriedForward = Boolean(prevYearRows[0]) || prior.net != null;
  }

  const bankBalance = yearRows[0]?.bank_balance != null ? Number(yearRows[0].bank_balance) : null;

  const activeEntries = allEntries.filter((e) => !e.voided_at);
  let totalIncome = 0;
  let totalExpenses = 0;

  const monthBuckets = new Map<string, { income: number; expense: number }>();
  for (const m of range.months) monthBuckets.set(m.key, { income: 0, expense: 0 });

  for (const e of activeEntries) {
    const amt = cents(e.amount);
    const key = e.entry_date.slice(0, 7);
    const bucket = monthBuckets.get(key);
    if (e.entry_type === "income") {
      totalIncome += amt;
      if (bucket) bucket.income += amt;
    } else {
      totalExpenses += amt;
      if (bucket) bucket.expense += amt;
    }
  }

  let running = opening;
  const monthly = range.months.map((m) => {
    const b = monthBuckets.get(m.key)!;
    const net = b.income - b.expense;
    running += net;
    return {
      month: m.key,
      label: m.label,
      income: b.income / 100,
      expenses: b.expense / 100,
      net: net / 100,
      balance: running / 100,
    };
  });

  const closingBalance = running / 100;
  const cashOnHand = bankBalance != null ? (running - cents(bankBalance)) / 100 : null;

  const filteredEntries = allEntries
    .filter((e) => includeVoided || !e.voided_at)
    .filter((e) => !monthFilter || e.entry_date.startsWith(monthFilter))
    .filter((e) => !typeFilter || e.entry_type === typeFilter)
    .map((e) => ({ ...e, amount: Number(e.amount) }));

  return c.json({
    start_year: startYear,
    start_month: startMonth,
    label: range.label,
    start: range.start,
    end: range.end,
    opening_balance: opening / 100,
    carried_forward: carriedForward,
    total_income: totalIncome / 100,
    total_expenses: totalExpenses / 100,
    surplus_deficit: (totalIncome - totalExpenses) / 100,
    closing_balance: closingBalance,
    bank_balance: bankBalance,
    cash_on_hand: cashOnHand,
    monthly,
    entries: filteredEntries,
  });
});

const yearSettingsSchema = z.object({
  opening_balance: z.number().min(-999_999_999).max(999_999_999).optional(),
  bank_balance: z.number().min(-999_999_999).max(999_999_999).optional().nullable(),
});

ledgerRoutes.put("/years/:startYear", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const startYear = parseInt(c.req.param("startYear"), 10);
  if (!Number.isInteger(startYear) || startYear < 2000 || startYear > 2100) {
    return c.json({ error: "Invalid financial year" }, 400);
  }
  const parsed = yearSettingsSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Invalid balance value" }, 400);
  }

  const existing = await query<{ opening_balance: string; bank_balance: string | null }>(
    "select opening_balance, bank_balance from ledger_years where organization_id = $1 and start_year = $2",
    [orgId, startYear]
  );

  const opening = parsed.data.opening_balance !== undefined
    ? parsed.data.opening_balance
    : Number(existing[0]?.opening_balance ?? 0);
  const bank = parsed.data.bank_balance !== undefined
    ? parsed.data.bank_balance
    : existing[0]?.bank_balance != null
      ? Number(existing[0].bank_balance)
      : null;

  const rows = await query(
    `insert into ledger_years (organization_id, start_year, opening_balance, bank_balance, updated_at)
     values ($1, $2, $3, $4, now())
     on conflict (organization_id, start_year)
     do update set opening_balance = excluded.opening_balance, bank_balance = excluded.bank_balance, updated_at = now()
     returning start_year, opening_balance::numeric(12,2), bank_balance::numeric(12,2)`,
    [orgId, startYear, opening, bank]
  );

  return c.json(rows[0]);
});

const entrySchema = z.object({
  entry_date: z.string().regex(DATE_RE, "entry_date must be YYYY-MM-DD"),
  entry_type: z.enum(["income", "expense"]),
  category: z.string().trim().min(1).max(80),
  details: z.string().trim().max(300).optional().nullable(),
  amount: z.number().positive().max(999_999_999),
  reference: z.string().trim().max(120).optional().nullable(),
});

ledgerRoutes.post("/entries", async (c) => {
  const user = c.get("user") as AuthUser;
  const parsed = entrySchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Invalid ledger entry" }, 400);
  }
  const b = parsed.data;
  if (b.entry_type === "income") {
    const [fund] = await query(
      "select 1 from contribution_categories where organization_id=$1 and lower(name)=lower($2) limit 1",
      [user.organization_id, b.category]
    );
    if (fund || /^(tithes?|offerings?|building fund|other donations?)$/i.test(b.category)) {
      return c.json({ error: "Record this income in Giving. It will appear in the ledger automatically." }, 400);
    }
  }
  const recorderName = await getUserName(user.id);
  const rows = await query(
    `insert into ledger_entries
       (organization_id, entry_date, entry_type, category, details, amount, reference, recorded_by, recorded_by_name)
     values ($1, $2::date, $3, $4, $5, $6, $7, $8, $9)
     returning *, to_char(entry_date, 'YYYY-MM-DD') as entry_date`,
    [user.organization_id, b.entry_date, b.entry_type, b.category, b.details || null, b.amount, b.reference || null, user.id, recorderName]
  );
  return c.json(rows[0], 201);
});

const voidSchema = z.object({
  reason: z.string().trim().min(1, "Please provide a reason for voiding").max(300),
});

ledgerRoutes.post("/entries/:id/void", async (c) => {
  const user = c.get("user") as AuthUser;
  const id = c.req.param("id");
  if (id.startsWith("giving:")) return c.json({ error: "Void the original gift in Giving." }, 400);
  const parsed = voidSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Void reason is required" }, 400);
  }
  const voiderName = await getUserName(user.id);
  const rows = await query(
    `update ledger_entries
     set voided_at = now(), voided_by = $3, voided_by_name = $4, void_reason = $5
     where id = $1 and organization_id = $2 and voided_at is null
     returning *, to_char(entry_date, 'YYYY-MM-DD') as entry_date`,
    [id, user.organization_id, user.id, voiderName, parsed.data.reason]
  );
  if (!rows[0]) return c.json({ error: "Entry not found or already voided" }, 404);
  return c.json(rows[0]);
});
