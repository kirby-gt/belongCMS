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
| #1 | Reports area (attendance summary, absentees, member directory, milestones, ministry roster), dashboard birthdays, in-app guide, attendance capture |
| #2 | Interface refresh: sage & sand palette, square corners, serif headings, wider layout |
| #3 | Left sidebar navigation, developer credit line |
| #4 | Operator alert emails (new trial signup, MMG payment submitted); real MMG number and GYD 5,000/month price on Billing |
| #5 | Ministries and Households pages; clickable dashboard stat cards |
| #6 | Security hardening: DB/API no longer exposed, required secrets, cross-church write fix, image-only uploads, security headers |
| #7 | Starter ministries seeded for new churches (backfilled for existing ones); empty state on the member form |
| #8 | Release versioning (SemVer, starting at v1.0.0); version shown in the sidebar footer and `GET /health` |
| #9 | **Slices 1–5 in one PR.** Church team: invites by email, staff/leader/treasurer roles enforced in the API, last-admin guard. Data protection: encrypted backup script (`scripts/backup-db.sh`), login/signup/reset rate limits, member photos served only to the same church. Giving: editable categories, quick batch entry, void-not-delete, loose offerings, building-fund progress, member giving statements. Growth and conversion report. Member profile with notes. Also the **church ledger** (not a planned slice): income and expenses per financial year, with opening and closing balances |
| #10 | Release v1.1.0 |
| #12 | Giving card on the Dashboard, shown only to admin and treasurer |
| #13 | Admin console subscriptions: tick the months a payment covers, extend a trial, cancel; billing history per church |
| #14 | Removed users, role changes and password resets end sessions at once; a canceled church can't restore itself; the API survives lost database connections |
| #15 | Release v1.2.0. Import: day-first or month-first dates, much faster, safe to send again. CSV exports can't run formulas. Only admins delete members or change the QR link; people delete their own notes. One service per type per date. Backups include member photos |
| #16 | Release v1.2.1. Team invites: the name and email boxes were too narrow to use; if the invite email fails, the admin gets the link to pass on |

Decisions settled by #9: D1, D2, D3, D4, D6, D7 (see Open decisions).

## Next slices

### Secretary and ministry heads

Agreed 2027-01-02. Three slices, each shipped on its own.

1. **Secretary role** (built for #17). Everything staff can do, plus deleting members
   and managing the visitor QR code. No giving, ledger, billing, church settings or
   team management. Also limits subscription payments to admin and treasurer, and
   lets a church that lapsed past its grace days pay again (Billing hid the form).
   **Schema change**: re-apply `db/schema.sql` before rebuilding.
2. **Ministry heads.** Turns `leader` into a role that sees only its own ministries.
   Until then a leader sees everything staff do.
   - The admin assigns each leader to one or more ministries; a ministry can have
     several leaders.
   - Their home page is a dashboard for that ministry: its people, upcoming
     birthdays, recent activities. They can look at people, not add or edit them, and
     never see pastoral notes.
   - Activity log per ministry: date, title, type, what happened, who came, visitor
     count. Separate from service attendance, so averages don't change. No money.
   - The API must refuse a leader everywhere else (members, households, visitors,
     attendance, reports, the church dashboard). New routes should be closed to
     leaders unless opened on purpose.
3. **Ministry reports.** By quarter or year: activities, turnout, who took part,
   compared with the period before. Quarters and years follow each church's own
   `fiscal_year_start_month`, like the ledger. Print and CSV. Admin and secretary can
   also get one report covering every ministry.

### Follow-ups from #9

- **Backups running for real**: nothing is scheduled for Belong on the VPS yet
  (checked 2026-12-30). Schedule `scripts/backup-db.sh` nightly with an off-box
  copy (`RCLONE_REMOTE`; rclone isn't installed there). The steps are under
  "Backups" in README.md, and a restore was tested locally for #15.

## Later / parked

- **Paid tiers.** Only needed if giving becomes a higher-priced feature (D5).
  Needs its own design pass first; see CLAUDE.md.
- Offering batches per service and reconciling them against bank deposits.
- A general audit log (beyond giving): who exported, deleted, or signed in.
- PWA install and push notifications (shelved; email alerts work).
- Native Excel / server-generated PDF exports.

## Open decisions

| # | Question | Answer | Status |
|---|---|---|---|
| D1 | How does an invited user get a password? | Emailed invite link; they set it themselves | Settled (#9) |
| D2 | Which roles can the admin assign? Co-admins allowed? | Secretary, treasurer, staff, leader. One admin per church | Settled (#9, #17) |
| D3 | Include removing users? | Yes, with a last-admin guard | Settled (#9) |
| D4 | Who can see giving? | Admin and treasurer only (the ledger too) | Settled (#9) |
| D5 | Is giving part of the current GYD 5,000 plan, or a higher tier? | Business decision. Giving currently ships to every active church, with no tier gating | **Open** |
| D6 | Categories: fixed five, or five defaults each church can edit? | Five editable defaults | Settled (#9) |
| D7 | Record loose/plate offerings without a member? | Yes | Settled (#9) |
| D8 | Can a secretary manage the team? | No: they could invite a second login for themselves as treasurer | Settled (#17) |
| D9 | Can ministry heads add or edit people? | View only to start with; admin or secretary chooses who is in a ministry | Settled |
| D10 | Do ministry quarters follow the calendar or the financial year? | Each church's own financial year | Settled |
