# Belong

Church membership management, as a multi-tenant SaaS. Web app for recording member bio data, membership status, households, ministries, and attendance. Built for 100–5000 members per church.

## Stack
- **API**: Hono (Node.js) + PostgreSQL
- **Web**: React + Vite
- **Deployment**: Docker Compose (Postgres + API + Nginx-served frontend)

## Local development (without Docker)

**1. Database**
Install Postgres locally, then:
```
createdb church_membership
psql church_membership -f db/schema.sql
```

**2. API**
```
cd api
npm install
cp .env.example .env   # set JWT_SECRET (openssl rand -hex 32); edit DATABASE_URL if needed
npm run dev
```
API runs on http://localhost:3001

Create your first admin user:
```
npx tsx src/seed.ts admin@yourchurch.org yourpassword "Your Name"
```

**3. Frontend**
```
cd web
npm install
npm run dev
```
Frontend runs on http://localhost:5173 — log in with the admin account you seeded.

## Deploying on a VPS (Docker Compose)

Two ways to expose the web app: **bare IP:port** (below), or **behind Traefik
with a domain + TLS** (next section). Pick one — don't do both on the same box.

### Bare IP:port

From the project root:
```
cp .env.example .env            # set DB_PASSWORD, JWT_SECRET; VITE_API_URL defaults to /api
cp docker-compose.override.yml.example docker-compose.override.yml   # publishes web on :8080
docker compose up -d --build
```

This starts Postgres, the API, and the web app. Only `web` gets a host port;
Postgres and the API are reachable only inside the compose network. The web container's
Nginx serves the frontend **and reverse-proxies `/api` to the API**, so the whole
app is one origin — no CORS, and it works the same over a bare IP or a domain.
`web` gets its host port from the override file (or from Traefik labels — below).
Don't publish `db`/`api` ports on a server: Docker-published ports bypass
host firewalls such as ufw.

Seed your first admin user:
```
docker compose exec api npx tsx src/seed.ts admin@yourchurch.org yourpassword "Your Name"
```
Grant the cross-tenant platform operator flag (for the `/admin` console):
```
docker compose exec api npx tsx src/promote-superadmin.ts admin@yourchurch.org
```

### Deploying behind Traefik (domain + TLS)

Assumes a **shared Traefik already running on the box** with `network_mode: host`
and the Docker-label provider (letsencrypt HTTP-01, global HTTP→HTTPS redirect).
Host-mode Traefik reaches the container over its bridge network, so
`docker-compose.prod.yml` only adds routing labels to `web` — no network config.
Nginx still handles `/api` internally, so one router is enough.

1. `rm -f docker-compose.override.yml` if it exists — on a Traefik box it must
   not be present (whenever `COMPOSE_FILE` isn't picked up it silently wins and
   `web` comes up with no Traefik labels → bare `404 page not found`).
2. In `.env`:
   ```
   COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml
   APP_DOMAIN=belongcms.org
   APP_URL=https://belongcms.org
   # optional, defaults shown:
   # TRAEFIK_CERTRESOLVER=letsencrypt
   # TRAEFIK_ENTRYPOINT=websecure
   ```
   `COMPOSE_FILE` makes every bare `docker compose` (run from this directory)
   pick up the overlay. If a deploy script runs `docker compose` from elsewhere
   or under `sudo`, pass `--env-file .env` or the explicit
   `-f docker-compose.yml -f docker-compose.prod.yml` instead.
3. Point the domain's A record (and `www`) at the server, then
   `docker compose up -d --build`.

Verify after a deploy:
```
docker compose config | grep traefik.http.routers.belongcms.rule   # overlay merged, right host
docker inspect "$(docker compose ps -q web)" \
  --format '{{json .Config.Labels}}' | tr , '\n' | grep traefik      # labels on the running container
curl -sI https://belongcms.org | head -1
```

Traefik fetches the cert on first request (~1 min). No container publishes a
host port in this mode — Traefik reaches `web` over the bridge network, and
`db`/`api` are internal only.

## Backups

`scripts/backup-db.sh` writes two encrypted files to `backups/`: the database, and
the uploaded member photos. It keeps 30 days of them.

**Schedule it nightly on the server:**

1. Choose a long passphrase and save it somewhere other than the server, such as a
   password manager. Without it the backups can't be opened.
2. Put it in a file only root can read:
   ```
   install -m 600 /dev/null /etc/belong-backup.env
   nano /etc/belong-backup.env      # BACKUP_PASSPHRASE='...'
   ```
   To also copy each backup off the server, install and configure
   [rclone](https://rclone.org), then add `RCLONE_REMOTE='remote:path'`. Without
   this, losing the server loses the backups too.
3. Add this line with `crontab -e`, using the path to this repo:
   ```
   45 2 * * * set -a; . /etc/belong-backup.env; set +a; /docker/belongcms/scripts/backup-db.sh >> /var/log/belong-backup.log 2>&1
   ```

**Restore**, from the repo root. This replaces what is in the database now:
```
set -a; . /etc/belong-backup.env; set +a
STAMP=20261230_024500     # from the file names in backups/
decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$1"; }

# Check the files before touching anything. Stop here if this doesn't print "good".
decrypt backups/belong_$STAMP.sql.gz.enc > restore.sql.gz && gunzip -t restore.sql.gz \
  && decrypt backups/belong_$STAMP.uploads.tar.enc > restore.tar && tar -tf restore.tar > /dev/null && echo good

docker compose stop web
gunzip -c restore.sql.gz \
  | docker compose exec -T db psql -q -U postgres -d church_membership -v ON_ERROR_STOP=1 --single-transaction
docker compose exec -T api tar -C /app -xf - < restore.tar
docker compose start web
```
Then delete `restore.sql.gz` and `restore.tar`: they aren't encrypted.

## What's built (v1)

- Member records: personal info, membership status (Visitor / New convert / Member / Inactive), date joined, baptism date, occupation, emergency contact
- Household/family grouping
- Ministry/department assignment (multi-select per member)
- Search and filter members by name/status/ministry, with pagination
- Attendance: create a service by date, check members in/out, view per-service attendance
- CSV import: bulk-load members from a spreadsheet — download the template from the Import page, fill it in as you digitize paper records, upload. Household and ministry names are matched or created automatically. Failed rows are reported individually so one bad row doesn't block the rest, and people already in the member list are skipped, so a corrected file can be uploaded again.
- Reports: attendance summary (with period-over-period comparison), absentee / at-risk list, member directory, birthdays & anniversaries by month, ministry roster — each downloadable as CSV and printable to PDF
- Role-based login (admin/staff/leader roles exist in the schema; UI currently treats all logged-in users the same — restricting by role in the UI is a natural next step)

## Not yet built (roadmap)
- Native Excel (.xlsx) / server-rendered PDF export (reports currently export CSV and print to PDF via the browser)
- Ministry-leader-scoped access to reports and dashboards
- Growth / conversion-pipeline reports (the `member_status_history` log that feeds them is being recorded now)
- Giving/tithes tracking (kept separate deliberately — flag when you're ready to add it, since it needs tighter access control)

## Data entry tip
Since you're digitizing from paper, the member form auto-creates a household on save if you type a new household name instead of picking an existing one — no need to pre-create households first.
