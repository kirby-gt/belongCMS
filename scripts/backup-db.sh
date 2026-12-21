#!/usr/bin/env bash
set -euo pipefail

# Automated nightly PostgreSQL backup for Belong.
# Requires:
#   BACKUP_PASSPHRASE  (strong passphrase for AES-256 encryption via openssl)
# Optional:
#   BACKUP_DIR         (default: ./backups)
#   RETENTION_DAYS     (default: 30)
#   RCLONE_REMOTE      (optional remote path, e.g. s3:belong-backups/prod)
#
# Restore example:
#   openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in belong_YYYYMMDD_HHMMSS.sql.gz.enc \
#     | gunzip \
#     | docker compose exec -T db psql -U postgres -d church_membership

BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
TIMESTAMP="$(date -u +%Y%m%d_%H%M%S)"
OUT_FILE="${BACKUP_DIR}/belong_${TIMESTAMP}.sql.gz.enc"

if [[ -z "${BACKUP_PASSPHRASE:-}" ]]; then
  echo "ERROR: BACKUP_PASSPHRASE must be set." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

echo "Dumping database to ${OUT_FILE}..."
docker compose exec -T db pg_dump -U postgres -d church_membership --clean --if-exists \
  | gzip -9 \
  | openssl enc -aes-256-cbc -salt -pbkdf2 -pass env:BACKUP_PASSPHRASE -out "$OUT_FILE"

if [[ -n "${RCLONE_REMOTE:-}" ]]; then
  echo "Uploading ${OUT_FILE} to ${RCLONE_REMOTE}..."
  rclone copy "$OUT_FILE" "$RCLONE_REMOTE"
fi

echo "Pruning local backups older than ${RETENTION_DAYS} days..."
find "$BACKUP_DIR" -name 'belong_*.sql.gz.enc' -type f -mtime +"$RETENTION_DAYS" -delete

echo "Backup complete: ${OUT_FILE}"
