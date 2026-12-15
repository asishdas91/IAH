#!/bin/bash
# Drift check: does the server still match the commit that was last deployed? Read-only.
BASE=${IAH_BASE:-/opt/iah-deploy}
TARGET=${1:-prod}
case "$TARGET" in prod) CFG="$BASE/config.env"; SUF="";; uat) CFG="$BASE/config.uat.env"; SUF=".uat";; *) echo "unknown target"; exit 2;; esac
[ -f "$CFG" ] || { echo "target $TARGET is not set up"; exit 2; }
source "$CFG"
sha=$(cat "$BASE/CURRENT$SUF" 2>/dev/null) || { echo "nothing deployed yet"; exit 1; }
inc="$BASE/incoming/$sha"; [ -f "$inc/MANIFEST.sha256" ] || { echo "manifest for ${sha:0:8} no longer kept"; exit 1; }
declare -A MAP=([backend]="$APP_BACKEND" [web]="$APP_WEB" [nse_integration]="$APP_GATEWAY")
changed=0
echo "[$TARGET] Checking server against commit ${sha:0:8}"
while read -r hash path; do
  top=${path%%/*}; rest=${path#*/}; f="${MAP[$top]}/$rest"
  if [ ! -f "$f" ]; then echo "MISSING   $path"; changed=1
  elif [ "$(sha256sum "$f" | cut -c1-64)" != "$hash" ]; then echo "MODIFIED  $path"; changed=1; fi
done < "$inc/MANIFEST.sha256"
for top in "${!MAP[@]}"; do
  ( cd "${MAP[$top]}" && find . -type f ! -path './node_modules/*' ! -path './data/*' ! -path './logs/*' ! -path './dist/*' ! -path './venv/*' ! -path './.venv/*' ! -path './uploads/*' \
      ! -path './backups/*' ! -name '.env' ! -name '.env.*' ! -name '*.db' ! -name '*.key' ! -name '*.pem' ! -name '.lockhash' ! -name '*.pyc' ! -name '*.jsonl' ! -path '*/__pycache__/*' -print ) \
  | sed "s#^\./#$top/#" | while read -r p; do grep -qF -- " $p" "$inc/MANIFEST.sha256" || echo "EXTRA     $p (on server, not in Git)"; done
done
[ -f "$APP_WEB/dist/index.html" ] || { echo "MISSING   web/dist/index.html"; changed=1; }
[ $changed = 0 ] && echo "No differences in tracked files." || echo "Differences found."
