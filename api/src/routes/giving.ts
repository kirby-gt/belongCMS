import { Hono } from "hono";
import { z } from "zod";
import { query, withTransaction } from "../db.js";
import { requireRole, type AuthUser } from "../auth.js";

export const givingRoutes = new Hono();

// Giving records are restricted to admin and treasurer — enforced server-side.
givingRoutes.use("*", requireRole("admin", "treasurer"));

const METHODS = ["cash", "cheque", "mmg", "bank_transfer"] as const;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function getUserName(userId: string): Promise<string> {
  const rows = await query<{ name: string }>("select name from users where id = $1", [userId]);
  return rows[0]?.name || "Unknown";
}

// Only expose the directory fields needed for choosing a giver.
givingRoutes.get("/givers", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  return c.json(await query(
    "select id, full_name from members where organization_id = $1 order by full_name, id", [orgId]
  ));
});

function isTithe(name: string) {
  return /^tithes?$/i.test(name.trim());
}

// --- Categories ---

givingRoutes.get("/categories", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const rows = await query(
    `select cc.*,
       count(co.id) filter (where co.voided_at is null)::int as contribution_count,
       coalesce(sum(co.amount) filter (where co.voided_at is null), 0)::numeric(12,2) as total_amount
     from contribution_categories cc
     left join contributions co on co.category_id = cc.id and co.organization_id = cc.organization_id
     where cc.organization_id = $1
     group by cc.id
     order by cc.is_active desc, cc.sort_order asc, cc.name asc`,
    [orgId]
  );
  return c.json(rows.map((cat) => ({ ...cat, requires_member: isTithe(cat.name) })));
});

const categoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  goal_amount: z.number().positive().max(999_999_999).optional().nullable(),
});

givingRoutes.post("/categories", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const parsed = categoryCreateSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Category name is required" }, 400);
  }
  try {
    const rows = await query(
      `insert into contribution_categories (organization_id, name, goal_amount, sort_order)
       values ($1, $2, $3, coalesce((select max(sort_order) from contribution_categories where organization_id = $1), 0) + 1)
       returning *`,
      [orgId, parsed.data.name, parsed.data.goal_amount ?? null]
    );
    return c.json(rows[0], 201);
  } catch (err: any) {
    if (err?.code === "23505") return c.json({ error: "A category with that name already exists" }, 409);
    throw err;
  }
});

const categoryPatchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  is_active: z.boolean().optional(),
  goal_amount: z.number().positive().max(999_999_999).optional().nullable(),
});

givingRoutes.patch("/categories/:id", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");
  const parsed = categoryPatchSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Invalid category update" }, 400);
  }
  const fields = Object.keys(parsed.data) as (keyof typeof parsed.data)[];
  if (!fields.length) return c.json({ error: "Nothing to update" }, 400);
  if (parsed.data.name) {
    const [current] = await query("select name from contribution_categories where id=$1 and organization_id=$2", [id, orgId]);
    if (current && isTithe(current.name) !== isTithe(parsed.data.name)) {
      return c.json({ error: "Keep tithes separate. Create a new category instead." }, 400);
    }
  }
  const setClause = fields.map((f, i) => `${f} = $${i + 3}`).join(", ");
  try {
    const rows = await query(
      `update contribution_categories set ${setClause} where id = $1 and organization_id = $2 returning *`,
      [id, orgId, ...fields.map((f) => parsed.data[f] ?? null)]
    );
    if (!rows[0]) return c.json({ error: "Category not found" }, 404);
    return c.json(rows[0]);
  } catch (err: any) {
    if (err?.code === "23505") return c.json({ error: "A category with that name already exists" }, 409);
    throw err;
  }
});

givingRoutes.delete("/categories/:id", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");
  const used = await query<{ count: string }>(
    "select count(*) from contributions where category_id = $1 and organization_id = $2",
    [id, orgId]
  );
  if (parseInt(used[0].count) > 0) {
    return c.json({ error: "This category has recorded contributions and can only be retired, not deleted." }, 409);
  }
  const rows = await query<{ id: string }>(
    "delete from contribution_categories where id = $1 and organization_id = $2 returning id",
    [id, orgId]
  );
  if (!rows[0]) return c.json({ error: "Category not found" }, 404);
  return c.json({ ok: true });
});

// --- Contributions ---

const contributionSchema = z.object({
  member_id: z.string().uuid().optional().nullable(),
  donor_name: z.string().trim().max(120).optional().nullable(),
  category_id: z.string().uuid(),
  amount: z.number().positive().max(999_999_999),
  received_on: z.string().regex(DATE_RE, "received_on must be YYYY-MM-DD"),
  method: z.enum(METHODS).default("cash"),
  reference: z.string().trim().max(120).optional().nullable(),
  service_id: z.string().uuid().optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
});

givingRoutes.get("/contributions", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const start = c.req.query("start");
  const end = c.req.query("end");
  const categoryId = c.req.query("category_id");
  const memberId = c.req.query("member_id");
  const method = c.req.query("method");
  const includeVoided = c.req.query("include_voided") === "true";

  const conditions = ["co.organization_id = $1"];
  const params: any[] = [orgId];

  if (!includeVoided) conditions.push("co.voided_at is null");
  if (start && DATE_RE.test(start)) {
    params.push(start);
    conditions.push(`co.received_on >= $${params.length}::date`);
  }
  if (end && DATE_RE.test(end)) {
    params.push(end);
    conditions.push(`co.received_on <= $${params.length}::date`);
  }
  if (categoryId) {
    params.push(categoryId);
    conditions.push(`co.category_id = $${params.length}`);
  }
  if (memberId) {
    params.push(memberId);
    conditions.push(`co.member_id = $${params.length}`);
  }
  if (method && (METHODS as readonly string[]).includes(method)) {
    params.push(method);
    conditions.push(`co.method = $${params.length}`);
  }

  const rows = await query(
    `select co.*,
       to_char(co.received_on, 'YYYY-MM-DD') as received_on,
       cc.name as category_name,
       m.full_name as member_name,
       s.name as service_name,
       to_char(s.service_date, 'YYYY-MM-DD') as service_date,
       s.service_type
     from contributions co
     join contribution_categories cc on cc.id = co.category_id
     left join members m on m.id = co.member_id
     left join services s on s.id = co.service_id
     where ${conditions.join(" and ")}
     order by co.received_on desc, co.created_at desc
     limit 500`,
    params
  );

  return c.json(rows);
});

const batchSchema = contributionSchema.pick({ received_on: true, service_id: true }).extend({
  items: z.array(contributionSchema.omit({ received_on: true, service_id: true })).min(1).max(200),
});

class InvalidGift extends Error {}

// Validate and save the entire batch together, including single-entry requests.
async function recordGifts(user: AuthUser, batch: z.infer<typeof batchSchema>) {
  const orgId = user.organization_id;
  const { received_on, service_id, items } = batch;
  const recorder = await getUserName(user.id);
  return withTransaction(async (client) => {
    if (service_id) {
      const service = await client.query("select id from services where id=$1 and organization_id=$2", [service_id, orgId]);
      if (!service.rowCount) throw new InvalidGift("Service not found");
    }
    const categories = await client.query(
      "select id, name from contribution_categories where organization_id=$1 and id=any($2::uuid[]) and is_active for share",
      [orgId, items.map((item) => item.category_id)]
    );
    const members = await client.query(
      "select id from members where organization_id=$1 and id=any($2::uuid[]) for key share",
      [orgId, items.map((item) => item.member_id).filter(Boolean)]
    );
    const names = new Map(categories.rows.map((row) => [row.id, row.name]));
    const ids = new Set(members.rows.map((row) => row.id));
    const inserted = [];
    for (const [index, item] of items.entries()) {
      const name = names.get(item.category_id);
      const line = "Line " + (index + 1) + ": ";
      if (!name) throw new InvalidGift(line + "Choose an active category.");
      if (isTithe(name) && !item.member_id) throw new InvalidGift(line + "Select a member for tithes.");
      if (item.member_id && !ids.has(item.member_id)) throw new InvalidGift(line + "Member not found.");
      if (item.member_id && item.donor_name) throw new InvalidGift(line + "Choose a member or enter a donor name.");
      const result = await client.query(
        `insert into contributions
           (organization_id, member_id, donor_name, category_id, amount, received_on, method, reference, service_id, note, recorded_by, recorded_by_name)
         values ($1,$2,$3,$4,$5,$6::date,$7,$8,$9,$10,$11,$12)
         returning *, to_char(received_on, 'YYYY-MM-DD') as received_on`,
        [orgId, item.member_id ?? null, item.donor_name || null, item.category_id, item.amount, received_on,
          item.method, item.reference || null, service_id ?? null, item.note || null, user.id, recorder]
      );
      inserted.push(result.rows[0]);
    }
    return inserted;
  });
}

for (const path of ["/contributions", "/contributions/batch"]) {
  givingRoutes.post(path, async (c) => {
    const single = path === "/contributions";
    const body = await c.req.json().catch(() => null);
    const parsed = batchSchema.safeParse(single ? { ...body, items: [body] } : body);
    if (!parsed.success) return c.json({ error: parsed.error.issues[0].message }, 400);
    try {
      const items = await recordGifts(c.get("user") as AuthUser, parsed.data);
      return c.json(single ? items[0] : { count: items.length, items }, 201);
    } catch (err) {
      if (err instanceof InvalidGift) return c.json({ error: err.message }, 400);
      throw err;
    }
  });
}

// Corrections are made by voiding — never silent edits or deletes.
const voidSchema = z.object({
  reason: z.string().trim().min(1, "Please provide a reason for voiding").max(300),
});

givingRoutes.post("/contributions/:id/void", async (c) => {
  const user = c.get("user") as AuthUser;
  const id = c.req.param("id");
  const parsed = voidSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: parsed.error.issues[0]?.message || "Void reason is required" }, 400);
  }
  const voiderName = await getUserName(user.id);
  const rows = await query(
    `update contributions
     set voided_at = now(), voided_by = $3, voided_by_name = $4, void_reason = $5
     where id = $1 and organization_id = $2 and voided_at is null
     returning *, to_char(received_on, 'YYYY-MM-DD') as received_on`,
    [id, user.organization_id, user.id, voiderName, parsed.data.reason]
  );
  if (!rows[0]) return c.json({ error: "Contribution not found or already voided" }, 404);
  return c.json(rows[0]);
});

// Summary report by category over a date range, compared to previous equal period.
givingRoutes.get("/summary", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const now = new Date();
  const defaultStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const defaultEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;

  const start = c.req.query("start") && DATE_RE.test(c.req.query("start")!) ? c.req.query("start")! : defaultStart;
  const end = c.req.query("end") && DATE_RE.test(c.req.query("end")!) ? c.req.query("end")! : defaultEnd;

  const startD = new Date(`${start}T00:00:00Z`);
  const endD = new Date(`${end}T00:00:00Z`);
  const prevEndD = new Date(startD.getTime() - 86_400_000);
  const prevStartD = new Date(prevEndD.getTime() - (endD.getTime() - startD.getTime()));
  const prevStart = prevStartD.toISOString().slice(0, 10);
  const prevEnd = prevEndD.toISOString().slice(0, 10);

  const [byCategory, byMethod, prevTotals, goals] = await Promise.all([
    query<{ category_id: string; name: string; total: string; count: number }>(
      `select cc.id as category_id, cc.name,
         coalesce(sum(co.amount), 0)::numeric(12,2) as total,
         count(co.id)::int as count
       from contribution_categories cc
       left join contributions co
         on co.category_id = cc.id
        and co.organization_id = $1
        and co.voided_at is null
        and co.received_on >= $2::date
        and co.received_on <= $3::date
       where cc.organization_id = $1
       group by cc.id, cc.name, cc.sort_order
       order by cc.sort_order asc, cc.name asc`,
      [orgId, start, end]
    ),
    query<{ method: string; total: string; count: number }>(
      `select method, sum(amount)::numeric(12,2) as total, count(*)::int as count
       from contributions
       where organization_id = $1 and voided_at is null
         and received_on >= $2::date and received_on <= $3::date
       group by method
       order by total desc`,
      [orgId, start, end]
    ),
    query<{ total: string; count: number }>(
      `select coalesce(sum(amount), 0)::numeric(12,2) as total, count(*)::int as count
       from contributions
       where organization_id = $1 and voided_at is null
         and received_on >= $2::date and received_on <= $3::date`,
      [orgId, prevStart, prevEnd]
    ),
    query<{ id: string; name: string; goal_amount: string; raised: string }>(
      `select cc.id, cc.name, cc.goal_amount::numeric(12,2) as goal_amount,
         coalesce(sum(co.amount), 0)::numeric(12,2) as raised
       from contribution_categories cc
       left join contributions co on co.category_id = cc.id and co.voided_at is null
       where cc.organization_id = $1 and cc.goal_amount is not null and cc.goal_amount > 0
       group by cc.id
       order by cc.sort_order asc, cc.name asc`,
      [orgId]
    ),
  ]);

  const total = byCategory.reduce((sum, r) => sum + Number(r.total), 0);
  const count = byCategory.reduce((sum, r) => sum + r.count, 0);

  return c.json({
    start,
    end,
    compare: { start: prevStart, end: prevEnd },
    total,
    count,
    previous_total: Number(prevTotals[0]?.total ?? 0),
    previous_count: prevTotals[0]?.count ?? 0,
    by_category: byCategory.map((r) => ({ ...r, total: Number(r.total) })),
    by_method: byMethod.map((r) => ({ ...r, total: Number(r.total) })),
    goals: goals.map((g) => ({ ...g, goal_amount: Number(g.goal_amount), raised: Number(g.raised) })),
  });
});

// Member annual giving statement.
givingRoutes.get("/members/:memberId/statement", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const memberId = c.req.param("memberId");
  const yearParam = parseInt(c.req.query("year") || String(new Date().getFullYear()), 10);
  const year = Number.isInteger(yearParam) && yearParam >= 2000 && yearParam <= 2100 ? yearParam : new Date().getFullYear();

  const members = await query<{ id: string; full_name: string; address: string | null; email: string | null; phone: string | null }>(
    "select id, full_name, address, email, phone from members where id = $1 and organization_id = $2",
    [memberId, orgId]
  );
  if (!members[0]) return c.json({ error: "Member not found" }, 404);

  const items = await query<{
    id: string;
    received_on: string;
    category_name: string;
    method: string;
    reference: string | null;
    amount: string;
    note: string | null;
  }>(
    `select co.id, to_char(co.received_on, 'YYYY-MM-DD') as received_on,
       cc.name as category_name, co.method, co.reference, co.amount::numeric(12,2) as amount, co.note
     from contributions co
     join contribution_categories cc on cc.id = co.category_id
     where co.organization_id = $1 and co.member_id = $2 and co.voided_at is null
       and co.received_on >= $3::date and co.received_on <= $4::date
     order by co.received_on asc, co.created_at asc`,
    [orgId, memberId, `${year}-01-01`, `${year}-12-31`]
  );

  const byCat = new Map<string, number>();
  let total = 0;
  for (const row of items) {
    const amt = Number(row.amount);
    total += amt;
    byCat.set(row.category_name, (byCat.get(row.category_name) ?? 0) + amt);
  }

  return c.json({
    year,
    member: members[0],
    total,
    by_category: Array.from(byCat.entries()).map(([name, amount]) => ({ name, amount })),
    items: items.map((r) => ({ ...r, amount: Number(r.amount) })),
  });
});
