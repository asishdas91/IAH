#!/bin/bash
# Runs as root (via sudo from receive.sh). Safe release: backup -> sync -> deps -> restart -> health check -> auto-rollback.
set -uo pipefail
BASE=${IAH_BASE:-/opt/iah-deploy}
source "$BASE/config.env"
exec 9>"$BASE/deploy.lock"; flock -n 9 || { echo "another deployment is running"; exit 3; }

# Never touched by a deployment, never overwritten, never deleted.
PROTECT=(--include=.env.example --exclude=.env --exclude='.env.*' --exclude=node_modules --exclude=data --exclude=logs --exclude=backups \
         --exclude=uploads --exclude=__pycache__ --exclude='*.pyc' --exclude='*.db' --exclude='*.key' --exclude='*.pem' \
         --exclude=.vault.key --exclude=venv --exclude=.venv --exclude=.lockhash --exclude='*.jsonl')
DEL=(); [ "${RSYNC_DELETE:-yes}" = yes ] && DEL=(--delete)
ts(){ date -u +%Y%m%dT%H%M%SZ; }
now=$(date +%s)

log_history(){ # status sha prev actor backup
  printf '{"ts":"%s","sha":"%s","prev":"%s","actor":"%s","status":"%s","backup":"%s","seconds":%s}\n' "$(ts)" "$2" "$3" "$4" "$1" "$5" "$(( $(date +%s) - now ))" >> "$BASE/history.jsonl"; }

sync_tree(){ # $1=source root (has backend/ web/ nse_integration/)  $2=extra rsync flags
  rsync -a "${DEL[@]}" "${PROTECT[@]}" $2 "$1/backend/"         "$APP_BACKEND/" || return 1
  rsync -a "${DEL[@]}" "${PROTECT[@]}" $2 "$1/web/"             "$APP_WEB/"     || return 1
  rsync -a "${DEL[@]}" "${PROTECT[@]}" $2 "$1/nse_integration/" "$APP_GATEWAY/" || return 1
}
healthy(){ for i in $(seq 1 30); do curl -fsS -m 3 "$1" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
restart_all(){
  ${SYSTEMCTL:-systemctl} restart "$GATEWAY_SERVICE" && ${SYSTEMCTL:-systemctl} restart "$BACKEND_SERVICE" || return 1
  healthy "$GATEWAY_HEALTH" && healthy "$BACKEND_HEALTH"
}
deps(){
  local h; h=$(sha256sum "$APP_BACKEND/package-lock.json" | cut -c1-64)
  if [ "$h" != "$(cat "$APP_BACKEND/.lockhash" 2>/dev/null)" ]; then
    echo ">> installing backend dependencies"; (cd "$APP_BACKEND" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund) || return 1; echo "$h" > "$APP_BACKEND/.lockhash"
  fi
  h=$(sha256sum "$APP_GATEWAY/requirements.txt" | cut -c1-64)
  if [ "$h" != "$(cat "$APP_GATEWAY/.lockhash" 2>/dev/null)" ]; then
    echo ">> installing gateway dependencies"; $GATEWAY_PYTHON -m pip install -q -r "$APP_GATEWAY/requirements.txt" || return 1; echo "$h" > "$APP_GATEWAY/.lockhash"
  fi
}
make_backup(){ # code only: secrets, data and logs are excluded by construction
  mkdir -p "$BASE/backups"; local f="$BASE/backups/$(ts)_${1:0:8}.tgz"
  tar czf "$f" --exclude=node_modules --exclude=data --exclude=logs --exclude=backups --exclude=uploads --exclude=__pycache__ \
      --exclude=.env --exclude='.env.*' --exclude='*.db' --exclude='*.key' --exclude='*.pem' --exclude=venv --exclude=.venv \
      -C "$(dirname "$APP_BACKEND")" "$(basename "$APP_BACKEND")" -C "$(dirname "$APP_WEB")" "$(basename "$APP_WEB")" \
      -C "$(dirname "$APP_GATEWAY")" "$(basename "$APP_GATEWAY")" 2>/dev/null
  echo "$f"
}
restore_backup(){ # $1=file
  local t; t=$(mktemp -d); mkdir -p "$t/backend" "$t/web" "$t/nse_integration"
  tar xzf "$1" -C "$t" || return 1
  sync_tree_from_backup "$t"
}
sync_tree_from_backup(){ # backup holds three dirs named after the app dirs
  rsync -a "${DEL[@]}" "${PROTECT[@]}" "$1/$(basename "$APP_BACKEND")/" "$APP_BACKEND/" &&
  rsync -a "${DEL[@]}" "${PROTECT[@]}" "$1/$(basename "$APP_WEB")/" "$APP_WEB/" &&
  rsync -a "${DEL[@]}" "${PROTECT[@]}" "$1/$(basename "$APP_GATEWAY")/" "$APP_GATEWAY/"
}

if [ "${1:-}" = "--rollback" ]; then
  f="$BASE/backups/$2"; actor="${3:-manual}"; prev=$(cat "$BASE/CURRENT" 2>/dev/null || echo none)
  [ -f "$f" ] || { echo "no such backup: $2"; ls -1t "$BASE/backups" | head; exit 4; }
  echo ">> rolling back to $2"; t=$(mktemp -d)
  tar xzf "$f" -C "$t" && sync_tree_from_backup "$t" && deps && restart_all \
    && { echo ">> rollback OK"; log_history ROLLBACK "${2:0:30}" "$prev" "$actor" "$2"; exit 0; } \
    || { echo "!! rollback FAILED"; log_history ROLLBACK_FAILED "$2" "$prev" "$actor" "$2"; exit 1; }
fi

if [ "${1:-}" = "--dry-run" ]; then
  sha="$2"; inc="$BASE/incoming/$sha"
  echo ">> dry run: files that WOULD change or be removed (nothing is modified)"
  sync_tree "$inc" "-n -i"; exit 0
fi

sha="$1"; actor="${2:-ci}"; inc="$BASE/incoming/$sha"
prev=$(cat "$BASE/CURRENT" 2>/dev/null || echo none)
for p in backend web/dist nse_integration MANIFEST.sha256; do [ -e "$inc/$p" ] || { echo "release is incomplete: missing $p"; log_history REJECTED "$sha" "$prev" "$actor" ""; exit 5; }; done
echo ">> deploying ${sha:0:8} (previous ${prev:0:8}) requested by $actor"

backup=$(make_backup "$prev"); echo ">> backup: $(basename "$backup")"

fail(){ echo "!! $1 - restoring previous version"
  restore_backup "$backup" && deps && restart_all && echo ">> previous version restored and healthy" || echo "!! RESTORE ALSO FAILED - manual attention needed"
  log_history FAILED_ROLLED_BACK "$sha" "$prev" "$actor" "$(basename "$backup")"; exit 1; }

sync_tree "$inc" "" || fail "file sync failed"
echo "$sha" > "$BASE/CURRENT.pending"
deps || fail "dependency install failed"
restart_all || fail "services did not become healthy"

mv "$BASE/CURRENT.pending" "$BASE/CURRENT"
# refresh the deployment tooling itself from this release (atomic swap, takes effect next run)
for s in deploy verify receive; do [ -f "$inc/deploy/bin/$s.sh" ] && install -m 755 "$inc/deploy/bin/$s.sh" "$BASE/bin/$s.sh.new" && mv "$BASE/bin/$s.sh.new" "$BASE/bin/$s.sh"; done
log_history SUCCESS "$sha" "$prev" "$actor" "$(basename "$backup")"
# housekeeping
ls -1t "$BASE/backups" | tail -n +$(( ${KEEP_BACKUPS:-15} + 1 )) | while read -r b; do rm -f "$BASE/backups/$b"; done
ls -1t "$BASE/incoming" | tail -n +6 | while read -r d; do rm -rf "$BASE/incoming/$d"; done
echo ">> SUCCESS: ${sha:0:8} is live ($(( $(date +%s) - now ))s)"
