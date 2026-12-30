#!/usr/bin/env bash
set -euo pipefail

# Nightly backup for Belong: the database, and the uploaded member photos (which
# live in the uploads_data volume, not in the database). Writes two encrypted
# files with the same timestamp. Scheduling and restore steps: see "Backups" in
# README.md.
#
# Requires:
#   BACKUP_PASSPHRASE  (strong passphrase for AES-256 encryption via openssl)
# Optional:
#   BACKUP_DIR         (default: ./backups in the repo)
#   RETENTION_DAYS     (default: 30)
#   RCLONE_REMOTE      (optional remote path, e.g. s3:belong-backups/prod)

# Cron starts in the home directory; docker compose needs the repo root.
cd "$(dirname "${BASH_SOURCE[0]}")/.."

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
TIMESTAMP="$(date -u +%Y%m%d_%H%M%S)"
DB_FILE="${BACKUP_DIR}/belong_${TIMESTAMP}.sql.gz.enc"
UPLOADS_FILE="${BACKUP_DIR}/belong_${TIMESTAMP}.uploads.tar.enc"

if [[ -z "${BACKUP_PASSPHRASE:-}" ]]; then
  echo "ERROR: BACKUP_PASSPHRASE must be set." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

encrypt() {
  openssl enc -aes-256-cbc -salt -pbkdf2 -pass env:BACKUP_PASSPHRASE
}

# Write to a .part file and rename it only once it is complete, so a failed run
# can't leave behind a file that looks like a good backup.
trap 'rm -f "$DB_FILE.part" "$UPLOADS_FILE.part"' EXIT

echo "Backing up the database to ${DB_FILE}..."
docker compose exec -T db pg_dump -U postgres -d church_membership --clean --if-exists \
  | gzip -9 | encrypt > "$DB_FILE.part"
mv "$DB_FILE.part" "$DB_FILE"

echo "Backing up member photos to ${UPLOADS_FILE}..."
docker compose exec -T api tar -C /app -cf - uploads | encrypt > "$UPLOADS_FILE.part"
mv "$UPLOADS_FILE.part" "$UPLOADS_FILE"

if [[ -n "${RCLONE_REMOTE:-}" ]]; then
  echo "Uploading both files to ${RCLONE_REMOTE}..."
  rclone copy "$DB_FILE" "$RCLONE_REMOTE"
  rclone copy "$UPLOADS_FILE" "$RCLONE_REMOTE"
fi

echo "Pruning local backups older than ${RETENTION_DAYS} days..."
find "$BACKUP_DIR" -name 'belong_*.enc' -type f -mtime +"$RETENTION_DAYS" -delete

echo "Backup complete."
