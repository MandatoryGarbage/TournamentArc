#!/bin/sh
# Nightly off-site backup: pg_dump --format=custom of DATABASE_URL, uploaded to S3-compatible storage,
# then dumps older than BACKUP_RETENTION_DAYS (default 14) are deleted. See docs/deployment.md.
set -eu

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_S3_ENDPOINT:?BACKUP_S3_ENDPOINT is required}"
: "${BACKUP_S3_BUCKET:?BACKUP_S3_BUCKET is required}"
: "${BACKUP_S3_ACCESS_KEY_ID:?BACKUP_S3_ACCESS_KEY_ID is required}"
: "${BACKUP_S3_SECRET_ACCESS_KEY:?BACKUP_S3_SECRET_ACCESS_KEY is required}"

PREFIX="${BACKUP_S3_PREFIX:-tournamentarc}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
export AWS_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"
export AWS_DEFAULT_REGION="${BACKUP_S3_REGION:-auto}"
export AWS_REQUEST_CHECKSUM_CALCULATION=when_required
export AWS_RESPONSE_CHECKSUM_VALIDATION=when_required

s3() { aws --endpoint-url "$BACKUP_S3_ENDPOINT" s3 "$@"; }

# Minimal Sentry report: POST an event to the DSN's store endpoint. Never fails the script itself.
report() {
  echo "backup failed: $1" >&2
  [ -n "${SENTRY_DSN:-}" ] || return 0
  rest="${SENTRY_DSN#*://}"
  key="${rest%%@*}"
  hostpath="${rest#*@}"
  host="${hostpath%%/*}"
  project="${hostpath##*/}"
  scheme="${SENTRY_DSN%%://*}"
  msg=$(printf '%s' "$1" | tr -d '"\' | tr '\n' ' ')
  curl -sS --max-time 15 -X POST "$scheme://$host/api/$project/store/" \
    -H "Content-Type: application/json" \
    -H "X-Sentry-Auth: Sentry sentry_version=7, sentry_key=$key, sentry_client=tournamentarc-backup/1.0" \
    -d "{\"message\":\"Database backup failed: $msg\",\"level\":\"error\",\"logger\":\"backup\",\"environment\":\"${SENTRY_ENVIRONMENT:-${RAILWAY_ENVIRONMENT_NAME:-unknown}}\",\"tags\":{\"service\":\"backup\"}}" \
    >/dev/null || echo "could not reach Sentry" >&2
}

dump_and_upload() {
  stamp=$(date -u +%Y-%m-%dT%H-%M-%SZ)
  file="/tmp/tournamentarc-$stamp.dump"
  trap 'rm -f "$file"' EXIT

  pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$file"
  # A dump pg_restore can't read is no backup: check the table of contents before uploading.
  pg_restore --list "$file" >/dev/null
  s3 cp --only-show-errors "$file" "s3://$BACKUP_S3_BUCKET/$PREFIX/tournamentarc-$stamp.dump"
  echo "uploaded $PREFIX/tournamentarc-$stamp.dump ($(wc -c <"$file") bytes)"

  # Prune: names carry their UTC time, so compare the date in the name to the cutoff.
  cutoff=$(date -u -d "@$(($(date -u +%s) - RETENTION_DAYS * 86400))" +%Y-%m-%dT%H-%M-%SZ)
  listing=$(s3 ls "s3://$BACKUP_S3_BUCKET/$PREFIX/")
  echo "$listing" | awk '{print $4}' | while read -r name; do
    case "$name" in
      tournamentarc-*.dump)
        t="${name#tournamentarc-}"
        t="${t%.dump}"
        if [ "$t" \< "$cutoff" ]; then
          s3 rm --only-show-errors "s3://$BACKUP_S3_BUCKET/$PREFIX/$name"
          echo "pruned $name"
        fi
        ;;
    esac
  done
}

# The work runs in a child shell so that `set -e` stops it at the first failure (it would be ignored
# inside a function called from an `if`). The parent reports the failure and exits non-zero.
if [ "${1:-}" = "--run" ]; then
  dump_and_upload
  exit 0
fi

if ! out=$(sh "$0" --run 2>&1); then
  echo "$out" >&2
  report "$out"
  exit 1
fi
echo "$out"
