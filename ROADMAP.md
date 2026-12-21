# Belong roadmap

Work ships in **slices**: small, self-contained increments that are usable on
their own. Each slice goes through the full cycle before the next starts:

1. Branch from `main` and build it.
2. Test on the local Docker stack: API checks plus a pass in a real browser.
3. Open a PR; the maintainer reviews and merges.
4. Deploy to the VPS (`git pull`, rebuild) and verify on the live site.

When a slice ships, move it to **Done** with its PR number and note any decisions
it settled. New ideas get added here as a slice rather than built ad hoc.

## Done

| PR | Slice |
|---|---|
| #2 | Interface refresh: sage & sand palette, square corners, serif headings, wider layout |
| #3 | Left sidebar navigation, developer credit line |
| #4 | Operator alert emails (new trial signup, MMG payment submitted); real MMG number and GYD 5,000/month price on Billing |
| #5 | Ministries and Households pages; clickable dashboard stat cards |
| #6 | Security hardening: DB/API no longer exposed, required secrets, cross-church write fix, image-only uploads, security headers |

## Next slices

### Slice 1: Church team (add users and roles)

**Why first:** until now every login can see and change everything. Giving
records (Slice 3) must be visible only to the right people, and that needs
real, server-enforced roles.

- The admin (whoever signed the church up) invites people by name, email and
  role. The invitee gets an emailed link to set their own password, reusing the
  password-reset pattern. Invite tokens are stored hashed and expire.
- Roles: **admin**, **staff**, **leader**, plus a new **treasurer** role for
  giving (see D4).
- The admin can remove users. The last admin can't be removed, so a church
  can't lock itself out.
- A Team page, visible to admins only. Role checks happen in the API
  (`requireRole`), not just by hiding things in the UI. This is the first real
  use of the `role` column.

### Slice 2: Protect the data before it gets more sensitive

**Why before giving:** financial records shouldn't live on a single disk with no
backup, and member data is already sensitive.

- Automated nightly `pg_dump`, encrypted and copied off the VPS. Write down the
  restore steps and test a restore once.
- Limit repeated login and forgot-password attempts.
- Member photos served only to logged-in users of the same church.

### Slice 3: Giving A (record contributions)

- **Categories per church**, created with five defaults: Offering, Tithes,
  Building Fund, Alabaster, Harvest. Each church can add, rename or retire
  categories. A category that already has records can be retired but not
  deleted.
- **Record a contribution**:
  - member (or none, for loose/plate offerings)
  - category
  - amount in GYD
  - date received
  - method: cash, cheque, MMG or bank transfer
  - reference (cheque number or MMG reference)
  - the service it was received at (optional)
  - note
- **Quick entry after a service**: add many lines quickly, with running totals
  per category, for the counting team.
- **Corrections by voiding, never silent edits or deletes.** A voided entry
  keeps who voided it, when, and why. Every entry records who entered it.
- **Access**: admin and treasurer only, enforced in the API. A member's giving
  history appears on their profile only for those roles.

Data model sketch:

```
contribution_categories
  id, organization_id, name, is_active, sort_order, goal_amount (nullable)
  unique (organization_id, name)

contributions
  id, organization_id, member_id (nullable), category_id, amount numeric(12,2) > 0,
  received_on date, method, reference, service_id (nullable), note,
  recorded_by (users.id), created_at,
  voided_at, voided_by, void_reason
```

Store amounts as `numeric(12,2)`, never floating point. Every query filters by
`organization_id`, as everywhere else in the app.

### Slice 4: Giving B (reports and statements)

- Totals by category for a month or date range, compared with the previous
  period. Exclude voided entries.
- **Member giving statement** for a year: printable and CSV, for members who
  ask for one.
- Building fund progress against its goal (`goal_amount`).
- A giving summary card on the Dashboard, shown only to admin and treasurer.

### Slice 5: Growth and conversion report

Membership growth and how people move from Visitor to New convert to Member
over time, built from `member_status_history`. The app already records this data
but nothing reads it yet.

## Later / parked

- **Paid tiers.** Only needed if giving becomes a higher-priced feature (D5).
  Needs its own design pass first; see CLAUDE.md.
- Offering batches per service and reconciling them against bank deposits.
- A general audit log (beyond giving): who exported, deleted, or signed in.
- Reports scoped to ministry leaders.
- PWA install and push notifications (shelved; email alerts work).
- Native Excel / server-generated PDF exports.

## Open decisions

Recommended answers are marked. Confirm or change each before its slice starts.

| # | Question | Recommendation | Slice |
|---|---|---|---|
| D1 | How does an invited user get a password? | Emailed invite link; they set it themselves | 1 |
| D2 | Which roles can the admin assign? Co-admins allowed? | Staff, leader, treasurer. One admin per church | 1 |
| D3 | Include removing users? | Yes, with a last-admin guard | 1 |
| D4 | Who can see giving? | Admin and treasurer only | 1, 3 |
| D5 | Is giving part of the current GYD 5,000 plan, or a higher tier? | Business decision. If it's a higher tier, design tiers before Slice 3 goes live | 3 |
| D6 | Categories: fixed five, or five defaults each church can edit? | Five editable defaults | 3 |
| D7 | Record loose/plate offerings without a member? | Yes | 3 |
