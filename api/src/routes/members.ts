import { Hono } from "hono";
import { z } from "zod";
import type { PoolClient } from "pg";
import { query, withTransaction } from "../db.js";
import { requireRole, type AuthUser } from "../auth.js";
import { parseImportDate } from "../importDates.js";
import { mkdir, writeFile, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import crypto from "node:crypto";

export const memberRoutes = new Hono();

const memberSchema = z.object({
  full_name: z.string().min(1),
  date_of_birth: z.string().optional().nullable(),
  gender: z.enum(["Male", "Female"]).optional().nullable(),
  marital_status: z.enum(["Single", "Married", "Widowed", "Divorced"]).optional().nullable(),
  phone: z.string().optional().nullable(),
  email: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  membership_status: z.enum(["Visitor", "New convert", "Member", "Inactive"]).default("Visitor"),
  date_joined: z.string().optional().nullable(),
  baptism_date: z.string().optional().nullable(),
  occupation: z.string().optional().nullable(),
  emergency_contact_name: z.string().optional().nullable(),
  emergency_contact_phone: z.string().optional().nullable(),
  household_id: z.string().uuid().optional().nullable(),
  is_head_of_household: z.boolean().optional(),
  ministry_ids: z.array(z.string().uuid()).optional(),
});

// GET /members?search=&status=&ministry_id=&page=&page_size=
memberRoutes.get("/", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const search = c.req.query("search")?.trim();
  const status = c.req.query("status");
  const ministryId = c.req.query("ministry_id");
  const page = Math.max(1, parseInt(c.req.query("page") ?? "1"));
  const pageSize = Math.min(100, Math.max(1, parseInt(c.req.query("page_size") ?? "25")));
  const offset = (page - 1) * pageSize;

  const conditions: string[] = ["m.organization_id = $1"];
  const params: any[] = [orgId];

  if (search) {
    params.push(`%${search}%`);
    conditions.push(`(m.full_name ilike $${params.length} or coalesce(m.phone, '') ilike $${params.length} or coalesce(m.email, '') ilike $${params.length})`);
  }
  if (status) {
    params.push(status);
    conditions.push(`m.membership_status = $${params.length}`);
  }
  if (ministryId) {
    params.push(ministryId);
    conditions.push(`exists (select 1 from member_ministries mm where mm.member_id = m.id and mm.ministry_id = $${params.length})`);
  }

  const where = `where ${conditions.join(" and ")}`;

  const countRows = await query<{ count: string }>(
    `select count(*) from members m ${where}`,
    params
  );
  const total = parseInt(countRows[0].count);

  params.push(pageSize, offset);
  const rows = await query(
    `select m.*, h.name as household_name
     from members m
     left join households h on h.id = m.household_id
     ${where}
     order by m.full_name asc
     limit $${params.length - 1} offset $${params.length}`,
    params
  );

  return c.json({ data: rows, page, page_size: pageSize, total });
});

memberRoutes.get("/:id", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");
  const rows = await query(
    `select m.*, h.name as household_name from members m left join households h on h.id = m.household_id
     where m.id = $1 and m.organization_id = $2`,
    [id, orgId]
  );
  if (!rows[0]) return c.json({ error: "Not found" }, 404);

  const ministries = await query(
    `select mi.id, mi.name from ministries mi
     join member_ministries mm on mm.ministry_id = mi.id
     where mm.member_id = $1`,
    [id]
  );
  return c.json({ ...rows[0], ministries });
});

memberRoutes.get("/:id/profile", async (c) => {
  const user = c.get("user") as AuthUser;
  const orgId = user.organization_id;
  const id = c.req.param("id");

  const rows = await query(
    `select m.*,
       to_char(m.date_of_birth, 'YYYY-MM-DD') as date_of_birth,
       to_char(m.date_joined, 'YYYY-MM-DD') as date_joined,
       to_char(m.baptism_date, 'YYYY-MM-DD') as baptism_date,
       h.name as household_name,
       h.address as household_address
     from members m
     left join households h on h.id = m.household_id
     where m.id = $1 and m.organization_id = $2`,
    [id, orgId]
  );
  const member = rows[0];
  if (!member) return c.json({ error: "Not found" }, 404);

  const [ministries, householdMembers, recentAttendance, statusHistory, notes] = await Promise.all([
    query(
      `select mi.id, mi.name from ministries mi
       join member_ministries mm on mm.ministry_id = mi.id
       where mm.member_id = $1 and mi.organization_id = $2
       order by mi.name asc`,
      [id, orgId]
    ),
    member.household_id
      ? query(
          `select id, full_name, membership_status, is_head_of_household, phone
           from members
           where household_id = $1 and organization_id = $2 and id != $3
           order by is_head_of_household desc, full_name asc`,
          [member.household_id, orgId, id]
        )
      : Promise.resolve([]),
    query(
      `select s.id as service_id, to_char(s.service_date, 'YYYY-MM-DD') as service_date,
         s.service_type, s.name, a.present
       from attendance a
       join services s on s.id = a.service_id
       where a.member_id = $1 and a.organization_id = $2
       order by s.service_date desc
       limit 12`,
      [id, orgId]
    ),
    query(
      `select id, old_status, new_status, changed_at
       from member_status_history
       where member_id = $1 and organization_id = $2
       order by changed_at desc
       limit 20`,
      [id, orgId]
    ),
    query(
      `select id, author_name, body, created_at, (author_id = $3 or $4) is true as can_delete
       from member_notes
       where member_id = $1 and organization_id = $2
       order by created_at desc`,
      [id, orgId, user.id, user.role === "admin"]
    ),
  ]);

  let giving_summary: { total: number; count: number; recent: any[] } | null = null;
  if (user.role === "admin" || user.role === "treasurer") {
    const [gTotal, gRecent] = await Promise.all([
      query<{ total: string; count: number }>(
        `select coalesce(sum(amount), 0)::numeric(12,2) as total, count(*)::int as count
         from contributions
         where organization_id = $1 and member_id = $2 and voided_at is null`,
        [orgId, id]
      ),
      query(
        `select co.id, to_char(co.received_on, 'YYYY-MM-DD') as received_on,
           cc.name as category_name, co.amount::numeric(12,2) as amount, co.method, co.reference
         from contributions co
         join contribution_categories cc on cc.id = co.category_id
         where co.organization_id = $1 and co.member_id = $2 and co.voided_at is null
         order by co.received_on desc, co.created_at desc
         limit 10`,
        [orgId, id]
      ),
    ]);
    giving_summary = {
      total: Number(gTotal[0]?.total ?? 0),
      count: gTotal[0]?.count ?? 0,
      recent: gRecent.map((r) => ({ ...r, amount: Number(r.amount) })),
    };
  }

  return c.json({
    ...member,
    ministries,
    household_members: householdMembers,
    recent_attendance: recentAttendance,
    status_history: statusHistory,
    notes,
    giving_summary,
  });
});

const noteSchema = z.object({
  body: z.string().trim().min(1, "Note cannot be empty").max(2000),
});

memberRoutes.post("/:id/notes", async (c) => {
  const user = c.get("user") as AuthUser;
  const id = c.req.param("id");
  const owned = await query("select id from members where id = $1 and organization_id = $2", [id, user.organization_id]);
  if (!owned[0]) return c.json({ error: "Member not found" }, 404);

  const parsed = noteSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message || "Note is required" }, 400);

  const userRows = await query<{ name: string }>("select name from users where id = $1", [user.id]);
  const rows = await query(
    `insert into member_notes (organization_id, member_id, author_id, author_name, body)
     values ($1, $2, $3, $4, $5)
     returning id, author_name, body, created_at, true as can_delete`,
    [user.organization_id, id, user.id, userRows[0]?.name || "Team member", parsed.data.body]
  );
  return c.json(rows[0], 201);
});

// People delete their own notes. An admin can delete any, or nobody could remove
// one whose author has left the team.
memberRoutes.delete("/:id/notes/:noteId", async (c) => {
  const user = c.get("user") as AuthUser;
  const id = c.req.param("id");
  const noteId = c.req.param("noteId");
  const notes = await query<{ author_id: string | null }>(
    "select author_id from member_notes where id = $1 and member_id = $2 and organization_id = $3",
    [noteId, id, user.organization_id]
  );
  if (!notes[0]) return c.json({ error: "Note not found" }, 404);
  if (user.role !== "admin" && notes[0].author_id !== user.id) {
    return c.json({ error: "Only the person who wrote this note, or an admin, can delete it" }, 403);
  }
  await query("delete from member_notes where id = $1 and organization_id = $2", [noteId, user.organization_id]);
  return c.json({ ok: true });
});

async function filterMinistryIdsForOrg(orgId: string, ministryIds: string[]): Promise<string[]> {
  if (!ministryIds.length) return [];
  const rows = await query<{ id: string }>(
    "select id from ministries where organization_id = $1 and id = any($2)",
    [orgId, ministryIds]
  );
  return rows.map((r) => r.id);
}

async function verifyHouseholdForOrg(orgId: string, householdId: string | null | undefined): Promise<string | null> {
  if (!householdId) return null;
  const rows = await query("select id from households where id = $1 and organization_id = $2", [householdId, orgId]);
  return rows[0] ? householdId : null;
}

memberRoutes.post("/", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const body = memberSchema.parse(await c.req.json());
  const { ministry_ids: rawMinistryIds, ...m } = body;
  const ministry_ids = rawMinistryIds ? await filterMinistryIdsForOrg(orgId, rawMinistryIds) : undefined;
  const householdId = await verifyHouseholdForOrg(orgId, m.household_id);

  const member = await withTransaction(async (client) => {
    const rows = await client.query(
      `insert into members
        (organization_id, full_name, date_of_birth, gender, marital_status, phone, email, address,
         membership_status, date_joined, baptism_date, occupation,
         emergency_contact_name, emergency_contact_phone, household_id, is_head_of_household)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       returning *`,
      [
        orgId, m.full_name, m.date_of_birth ?? null, m.gender ?? null, m.marital_status ?? null,
        m.phone ?? null, m.email ?? null, m.address ?? null, m.membership_status,
        m.date_joined ?? null, m.baptism_date ?? null, m.occupation ?? null,
        m.emergency_contact_name ?? null, m.emergency_contact_phone ?? null,
        householdId, m.is_head_of_household ?? false,
      ]
    );
    const created = rows.rows[0];

    // Seed the status history with the enrolment row (old_status null).
    await client.query(
      `insert into member_status_history (organization_id, member_id, old_status, new_status)
       values ($1, $2, null, $3)`,
      [orgId, created.id, created.membership_status]
    );

    if (ministry_ids?.length) {
      for (const ministryId of ministry_ids) {
        await client.query("insert into member_ministries (member_id, ministry_id) values ($1,$2) on conflict do nothing", [created.id, ministryId]);
      }
    }

    return created;
  });

  return c.json(member, 201);
});

memberRoutes.put("/:id", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");
  const body = memberSchema.partial().parse(await c.req.json());

  // Every write below (including the member_ministries reset, which has no
  // organization_id of its own) must only ever touch this org's member.
  const owned = await query("select id from members where id = $1 and organization_id = $2", [id, orgId]);
  if (!owned[0]) return c.json({ error: "Not found" }, 404);

  const { ministry_ids: rawMinistryIds, ...m } = body;
  const ministry_ids = rawMinistryIds ? await filterMinistryIdsForOrg(orgId, rawMinistryIds) : undefined;
  if ("household_id" in m) {
    (m as any).household_id = await verifyHouseholdForOrg(orgId, m.household_id);
  }

  const updated = await withTransaction(async (client) => {
    // If this update touches membership_status, capture the prior value first so
    // a genuine change can be logged to member_status_history.
    let priorStatus: string | undefined;
    if ("membership_status" in m) {
      const cur = await client.query<{ membership_status: string }>(
        "select membership_status from members where id = $1 and organization_id = $2",
        [id, orgId]
      );
      priorStatus = cur.rows[0]?.membership_status;
    }

    const fields = Object.keys(m);
    if (fields.length) {
      const setClause = fields.map((f, i) => `${f} = $${i + 3}`).join(", ");
      await client.query(
        `update members set ${setClause}, updated_at = now() where id = $1 and organization_id = $2`,
        [id, orgId, ...fields.map((f) => (m as any)[f])]
      );
    }

    if (
      "membership_status" in m &&
      priorStatus !== undefined &&
      (m as any).membership_status !== priorStatus
    ) {
      await client.query(
        `insert into member_status_history (organization_id, member_id, old_status, new_status)
         values ($1, $2, $3, $4)`,
        [orgId, id, priorStatus, (m as any).membership_status]
      );
    }

    if (ministry_ids) {
      await client.query("delete from member_ministries where member_id = $1", [id]);
      for (const ministryId of ministry_ids) {
        await client.query("insert into member_ministries (member_id, ministry_id) values ($1,$2) on conflict do nothing", [id, ministryId]);
      }
    }

    const rows = await client.query("select * from members where id = $1 and organization_id = $2", [id, orgId]);
    return rows.rows[0];
  });

  return c.json(updated);
});

memberRoutes.delete("/:id", requireRole("admin", "secretary"), async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");
  const removed = await withTransaction(async (client) => {
    await client.query("select id from members where id=$1 and organization_id=$2 for update", [id, orgId]);
    const linked = await client.query(
      "select 1 from contributions where member_id=$1 and organization_id=$2 and voided_at is null limit 1", [id, orgId]
    );
    if (linked.rowCount) return false;
    await client.query("delete from members where id=$1 and organization_id=$2", [id, orgId]);
    return true;
  });
  if (!removed) return c.json({ error: "This member has linked records. Mark them inactive instead." }, 409);
  return c.json({ ok: true });
});

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

// Pick the stored extension from the file's actual bytes, never from the
// client-supplied filename, so an uploaded .svg/.html can't be served as one.
function detectImageExt(b: Buffer): ".png" | ".jpg" | ".webp" | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return ".png";
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ".jpg";
  if (b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    return ".webp";
  }
  return null;
}

memberRoutes.post("/:id/photo", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const id = c.req.param("id");

  const members = await query<{ id: string; photo_url: string | null }>(
    "select id, photo_url from members where id = $1 and organization_id = $2",
    [id, orgId]
  );
  if (!members[0]) return c.json({ error: "Not found" }, 404);

  const formData = await c.req.parseBody();
  const photo = formData["photo"];

  if (!photo || typeof photo === "string") {
    return c.json({ error: "No photo provided" }, 400);
  }

  if (photo.size > MAX_PHOTO_BYTES) {
    return c.json({ error: "Photo must be 5 MB or smaller" }, 413);
  }

  const bytes = Buffer.from(await photo.arrayBuffer());
  const ext = detectImageExt(bytes);
  if (!ext) {
    return c.json({ error: "Photo must be a PNG, JPEG or WebP image" }, 400);
  }

  const uploadDir = join("uploads", orgId);
  await mkdir(uploadDir, { recursive: true });

  const fileName = `${crypto.randomUUID()}${ext}`;
  const filePath = join(uploadDir, fileName);

  await writeFile(filePath, bytes);

  const photoUrl = `/uploads/${orgId}/${fileName}`;

  await query("update members set photo_url = $1, updated_at = now() where id = $2 and organization_id = $3", [photoUrl, id, orgId]);

  const oldUrl = members[0].photo_url;
  if (oldUrl && oldUrl.startsWith(`/uploads/${orgId}/`)) {
    const oldFile = basename(oldUrl);
    await unlink(join(uploadDir, oldFile)).catch(() => {});
  }

  return c.json({ photo_url: photoUrl });
});

// Bulk import from parsed CSV rows.
// Each row may include household_name and ministries (comma- or semicolon-separated names)
// instead of ids — these get resolved/created automatically.
const cell = z.string().trim().optional().nullable();
const importRowSchema = z.object({
  full_name: z.string({ required_error: "Full name is required" }).trim().min(1, "Full name is required"),
  date_of_birth: cell,
  gender: cell,
  marital_status: cell,
  phone: cell,
  email: cell,
  address: cell,
  membership_status: cell,
  date_joined: cell,
  baptism_date: cell,
  occupation: cell,
  emergency_contact_name: cell,
  emergency_contact_phone: cell,
  household_name: cell,
  ministries: cell, // comma- or semicolon-separated
});

const importSchema = z.object({
  rows: z.array(z.unknown()).min(1),
  date_order: z.enum(["dmy", "mdy"]).default("dmy"),
});

const VALID_STATUSES = ["Visitor", "New convert", "Member", "Inactive"];
const VALID_GENDERS = ["Male", "Female"];
const VALID_MARITAL = ["Single", "Married", "Widowed", "Divorced"];

// Common synonyms seen in real-world exports that don't match VALID_STATUSES exactly.
const STATUS_ALIASES: Record<string, string> = {
  "regular attender": "Visitor",
  "attender": "Visitor",
  "leader": "Member",
};

// Spreadsheets hold "member" and "MEMBER" as often as "Member".
function matchOption(options: string[], raw: string | null | undefined): string | null {
  return options.find((option) => option.toLowerCase() === raw?.toLowerCase()) ?? null;
}

function resolveStatus(raw: string | null | undefined): string {
  return matchOption(VALID_STATUSES, raw) ?? STATUS_ALIASES[raw?.toLowerCase() ?? ""] ?? "Visitor";
}

// Placeholder text spreadsheets commonly use for "no value" instead of leaving the cell blank.
const BLANK_TOKENS = new Set(["no household", "none", "n/a", "na", "-", "not applicable"]);

// `known` remembers the ids already looked up, so that 5,000 rows sharing a few
// names don't each search for them again.
async function findOrCreateByName(
  client: PoolClient, table: "households" | "ministries", orgId: string, name: string, known: Map<string, string>
): Promise<string> {
  const key = `${table}:${name.toLowerCase()}`;
  let id = known.get(key);
  if (!id) {
    const found = await client.query<{ id: string }>(
      `select id from ${table} where organization_id = $1 and lower(name) = lower($2)`,
      [orgId, name]
    );
    const rows = found.rows.length
      ? found.rows
      : (await client.query<{ id: string }>(
          `insert into ${table} (organization_id, name) values ($1, $2) returning id`,
          [orgId, name]
        )).rows;
    id = rows[0].id;
    known.set(key, id);
  }
  return id;
}

interface ImportIdentity {
  full_name: string;
  date_of_birth: string | null;
  phone?: string | null;
  email?: string | null;
}

// Two records with the same key are taken to be the same person.
function identityKey(m: ImportIdentity): string {
  return JSON.stringify([m.full_name, m.date_of_birth, m.phone, m.email].map((v) => v?.trim().toLowerCase() || null));
}

memberRoutes.post("/import", async (c) => {
  const orgId = (c.get("user") as AuthUser).organization_id;
  const parsed = importSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: "No rows provided" }, 400);
  const { rows, date_order } = parsed.data;

  const results: { row: number; name?: string; status: "created" | "skipped" | "error"; message?: string }[] = [];

  // One transaction, because a commit per statement made 1,000 rows take most of
  // a minute, and so that a failed import leaves nothing behind. Each row has its
  // own savepoint, so a bad row still doesn't block the rest.
  await withTransaction(async (client) => {
    // One import at a time per church: a retry sent while the first is still
    // running waits here, then finds that import's members below.
    await client.query("select 1 from organizations where id = $1 for no key update", [orgId]);

    // Skipping people who are already members makes it safe to send a file again,
    // after a dropped connection or to fix the rows that failed.
    const members = await client.query<ImportIdentity>(
      `select full_name, to_char(date_of_birth, 'YYYY-MM-DD') as date_of_birth, phone, email
       from members where organization_id = $1`,
      [orgId]
    );
    const alreadyMembers = new Set(members.rows.map(identityKey));
    const known = new Map<string, string>();

    for (const [i, rawRow] of rows.entries()) {
      const result = { row: i + 1, name: (rawRow as any)?.full_name };
      let row: z.infer<typeof importRowSchema>;
      let dates: { birth: string | null; joined: string | null; baptism: string | null };
      try {
        row = importRowSchema.parse(rawRow);
        dates = {
          birth: parseImportDate(row.date_of_birth, "Date of birth", date_order),
          joined: parseImportDate(row.date_joined, "Date joined", date_order),
          baptism: parseImportDate(row.baptism_date, "Baptism date", date_order),
        };
      } catch (err: any) {
        results.push({ ...result, status: "error", message: err?.errors?.[0]?.message || err?.message || "Unknown error" });
        continue;
      }

      if (alreadyMembers.has(identityKey({ ...row, date_of_birth: dates.birth }))) {
        results.push({ ...result, status: "skipped", message: "Already in your member list" });
        continue;
      }

      await client.query("savepoint import_row");
      try {
        const status = resolveStatus(row.membership_status);
        const household = row.household_name;
        const householdId = household && !BLANK_TOKENS.has(household.toLowerCase())
          ? await findOrCreateByName(client, "households", orgId, household, known)
          : null;
        const ministryIds: string[] = [];
        for (const name of (row.ministries ?? "").split(/[,;]/).map((n) => n.trim()).filter(Boolean)) {
          ministryIds.push(await findOrCreateByName(client, "ministries", orgId, name, known));
        }

        const inserted = await client.query<{ id: string }>(
          `insert into members
            (organization_id, full_name, date_of_birth, gender, marital_status, phone, email, address,
             membership_status, date_joined, baptism_date, occupation,
             emergency_contact_name, emergency_contact_phone, household_id)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           returning id`,
          [
            orgId, row.full_name, dates.birth, matchOption(VALID_GENDERS, row.gender),
            matchOption(VALID_MARITAL, row.marital_status),
            row.phone || null, row.email || null, row.address || null, status,
            dates.joined, dates.baptism, row.occupation || null,
            row.emergency_contact_name || null, row.emergency_contact_phone || null,
            householdId,
          ]
        );
        const memberId = inserted.rows[0].id;

        await client.query(
          `insert into member_status_history (organization_id, member_id, old_status, new_status)
           values ($1, $2, null, $3)`,
          [orgId, memberId, status]
        );
        if (ministryIds.length) {
          await client.query(
            `insert into member_ministries (member_id, ministry_id)
             select $1, unnest($2::uuid[]) on conflict do nothing`,
            [memberId, ministryIds]
          );
        }

        await client.query("release savepoint import_row");
        results.push({ ...result, status: "created" });
      } catch (err: any) {
        await client.query("rollback to savepoint import_row; release savepoint import_row");
        known.clear(); // may hold a household or ministry that was just undone
        results.push({ ...result, status: "error", message: err?.message || "Unknown error" });
      }
    }
  });

  const count = (status: string) => results.filter((r) => r.status === status).length;
  return c.json({ created: count("created"), skipped: count("skipped"), error_count: count("error"), results });
});
