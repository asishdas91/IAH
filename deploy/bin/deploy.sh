#!/bin/bash
# Runs as root (via sudo from receive.sh). Safe release: backup -> sync -> deps -> restart -> health check -> auto-rollback.
#   deploy.sh <prod|uat> <sha> <actor>
#   deploy.sh --rollback <prod|uat> <backup-file> <actor>
#   deploy.sh --dry-run  <prod|uat> <sha>
set -uo pipefail
BASE=${IAH_BASE:-/opt/iah-deploy}
if [ "${1:-}" = "--list" ]; then ls -1t "$BASE/backups" 2>/dev/null | head -30; exit 0; fi
MODE=deploy
case "${1:-}" in --rollback) MODE=rollback; shift;; --dry-run) MODE=dry; shift;; esac
TARGET=${1:-}; [ $# -gt 0 ] && shift
case "$TARGET" in
  prod) CFG="$BASE/config.env"; SUF="";;
  uat)  CFG="$BASE/config.uat.env"; SUF=".uat";;
  *) echo "unknown target '$TARGET' (use prod or uat)"; exit 2;;
esac
[ -f "$CFG" ] || { echo "missing $CFG - target $TARGET is not set up on this server"; exit 2; }
source "$CFG"
exec 9>"$BASE/deploy.lock"; flock -n 9 || { echo "another deployment is running"; exit 3; }

# Never touched by a deployment, never overwritten, never deleted.
PROTECT=(--include=.env.example --exclude=.env --exclude='.env.*' --exclude=node_modules --exclude=data --exclude=logs --exclude=backups \
         --exclude=uploads --exclude=__pycache__ --exclude='*.pyc' --exclude='*.db' --exclude='*.key' --exclude='*.pem' \
         --exclude=.vault.key --exclude=venv --exclude=.venv --exclude=.lockhash --exclude='*.jsonl')
DEL=(); [ "${RSYNC_DELETE:-yes}" = yes ] && DEL=(--delete)
ts(){ date -u +%Y%m%dT%H%M%SZ; }
now=$(date +%s)

log_history(){ # status sha prev actor backup
  printf '{"ts":"%s","target":"%s","sha":"%s","prev":"%s","actor":"%s","status":"%s","backup":"%s","seconds":%s}\n' "$(ts)" "$TARGET" "$2" "$3" "$4" "$1" "$5" "$(( $(date +%s) - now ))" >> "$BASE/history.jsonl"; }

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
  mkdir -p "$BASE/backups"; local f="$BASE/backups/${TARGET}_$(ts)_${1:0:8}.tgz"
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

if [ "$MODE" = rollback ]; then
  bk="${1:-}"; actor="${2:-manual}"; prev=$(cat "$BASE/CURRENT$SUF" 2>/dev/null || echo none)
  case "$bk" in */*|"") echo "bad backup name"; exit 4;; esac
  if [ "$TARGET" = uat ]; then [[ $bk == uat_* ]] || { echo "that backup does not belong to uat"; exit 4; }
  else [[ $bk != uat_* ]] || { echo "that backup does not belong to prod"; exit 4; }; fi
  f="$BASE/backups/$bk"
  [ -f "$f" ] || { echo "no such backup: $bk"; ls -1t "$BASE/backups" | head; exit 4; }
  echo ">> [$TARGET] rolling back to $bk"; t=$(mktemp -d)
  tar xzf "$f" -C "$t" && sync_tree_from_backup "$t" && deps && restart_all \
    && { echo ">> rollback OK"; log_history ROLLBACK "${bk:0:30}" "$prev" "$actor" "$bk"; exit 0; } \
    || { echo "!! rollback FAILED"; log_history ROLLBACK_FAILED "$bk" "$prev" "$actor" "$bk"; exit 1; }
fi

if [ "$MODE" = dry ]; then
  sha="$1"; inc="$BASE/incoming/$sha"
  echo ">> [$TARGET] dry run: files that WOULD change or be removed (nothing is modified)"
  sync_tree "$inc" "-n -i"; exit 0
fi

sha="$1"; actor="${2:-ci}"; inc="$BASE/incoming/$sha"
prev=$(cat "$BASE/CURRENT$SUF" 2>/dev/null || echo none)
for p in backend web/dist nse_integration MANIFEST.sha256; do [ -e "$inc/$p" ] || { echo "release is incomplete: missing $p"; log_history REJECTED "$sha" "$prev" "$actor" ""; exit 5; }; done
echo ">> [$TARGET] deploying ${sha:0:8} (previous ${prev:0:8}) requested by $actor"

backup=$(make_backup "$prev"); echo ">> backup: $(basename "$backup")"

fail(){ echo "!! $1 - restoring previous version"
  # restoring must never depend on installs: put the old files back, then restart. Dependencies are only retried, not required.
  if restore_backup "$backup"; then
    deps || echo "(dependency install skipped during restore - previous packages are kept)"
    restart_all && echo ">> previous version restored and healthy" || echo "!! previous files restored but services are not healthy - manual attention needed"
  else
    echo "!! RESTORE FAILED - manual attention needed"
  fi
  log_history FAILED_ROLLED_BACK "$sha" "$prev" "$actor" "$(basename "$backup")"; exit 1; }

sync_tree "$inc" "" || fail "file sync failed"
echo "$sha" > "$BASE/CURRENT$SUF.pending"
deps || fail "dependency install failed"
restart_all || fail "services did not become healthy"

mv "$BASE/CURRENT$SUF.pending" "$BASE/CURRENT$SUF"
# refresh the deployment tooling itself from this release (atomic swap, takes effect next run)
for s in deploy verify receive; do [ -f "$inc/deploy/bin/$s.sh" ] && install -m 755 "$inc/deploy/bin/$s.sh" "$BASE/bin/$s.sh.new" && mv "$BASE/bin/$s.sh.new" "$BASE/bin/$s.sh"; done
log_history SUCCESS "$sha" "$prev" "$actor" "$(basename "$backup")"
# housekeeping
ls -1t "$BASE/backups" | grep -E "^${TARGET}_" | tail -n +$(( ${KEEP_BACKUPS:-15} + 1 )) | while read -r b; do rm -f "$BASE/backups/$b"; done
ls -1t "$BASE/incoming" | tail -n +6 | while read -r d; do rm -rf "$BASE/incoming/$d"; done
echo ">> SUCCESS [$TARGET]: ${sha:0:8} is live ($(( $(date +%s) - now ))s)"
