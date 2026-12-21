import { Hono } from "hono";
import { z } from "zod";
import { query } from "../db.js";
import type { AuthUser } from "../auth.js";

export const householdRoutes = new Hono();

householdRoutes.get("/", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const rows = await query(
    `select h.*, count(m.id)::int as member_count
     from households h
     left join members m on m.household_id = h.id
     where h.organization_id = $1
     group by h.id
     order by h.name asc`,
    [orgId]
  );
  return c.json(rows);
});

const householdSchema = z.object({
  name: z.string().trim().min(1).max(120),
  address: z.string().trim().max(300).optional().nullable(),
});

householdRoutes.post("/", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const parsed = householdSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "Household name is required (max 120 characters; address max 300)" }, 400);
  }
  const rows = await query(
    "insert into households (organization_id, name, address) values ($1, $2, $3) returning *",
    [orgId, parsed.data.name, parsed.data.address || null]
  );
  return c.json(rows[0], 201);
});

householdRoutes.get("/:id/members", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");
  const rows = await query(
    "select * from members where household_id = $1 and organization_id = $2 order by is_head_of_household desc, full_name",
    [id, orgId]
  );
  return c.json(rows);
});

householdRoutes.patch("/:id", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");
  const parsed = householdSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: "Household name is required (max 120 characters; address max 300)" }, 400);
  }
  const rows = await query(
    "update households set name = $3, address = $4 where id = $1 and organization_id = $2 returning *",
    [id, orgId, parsed.data.name, parsed.data.address || null]
  );
  if (!rows[0]) return c.json({ error: "Household not found" }, 404);
  return c.json(rows[0]);
});

householdRoutes.delete("/:id", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");
  const rows = await query<{ id: string }>(
    "delete from households where id = $1 and organization_id = $2 returning id",
    [id, orgId]
  );
  if (!rows[0]) return c.json({ error: "Household not found" }, 404);
  return c.json({ ok: true });
});
