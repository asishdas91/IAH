#!/bin/bash
# Forced SSH command for the 'deploy' user. The only things the CI key can do are the verbs below.
set -euo pipefail
BASE=/opt/iah-deploy
read -r verb arg1 arg2 <<<"${SSH_ORIGINAL_COMMAND:-}"
sha_re='^[0-9a-f]{40}$'; word_re='^[A-Za-z0-9_.-]{1,60}$'
case "$verb" in
  deploy)
    [[ $arg1 =~ $sha_re && ${arg2:-ci} =~ $word_re ]] || { echo "bad arguments"; exit 2; }
    dir="$BASE/incoming/$arg1"; rm -rf "$dir"; mkdir -p "$dir"
    tar xzf - -C "$dir" --no-same-owner --no-same-permissions
    exec sudo "$BASE/bin/deploy.sh" "$arg1" "${arg2:-ci}" ;;
  rollback)
    [[ ${arg1:-} =~ $word_re && ${arg2:-ci} =~ $word_re ]] || { echo "bad arguments"; exit 2; }
    exec sudo "$BASE/bin/deploy.sh" --rollback "$arg1" "${arg2:-ci}" ;;
  verify)  exec sudo "$BASE/bin/verify.sh" ;;
  history) tail -n 30 "$BASE/history.jsonl"; echo; echo "current: $(cat $BASE/CURRENT 2>/dev/null || echo none)"; ls -1t "$BASE/backups" | head -15 ;;
  *) echo "not allowed"; exit 2 ;;
esac
