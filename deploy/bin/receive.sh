#!/bin/bash
# Forced SSH command for the 'deploy' user. The only things the CI key can do are the verbs below.
set -euo pipefail
BASE=/opt/iah-deploy
read -r verb arg1 arg2 arg3 <<<"${SSH_ORIGINAL_COMMAND:-}"
sha_re='^[0-9a-f]{40}$'; word_re='^[A-Za-z0-9_.-]{1,60}$'; target_re='^(prod|uat)$'
case "$verb" in
  deploy)
    # new:    deploy <prod|uat> <sha> <actor>      old (prod only): deploy <sha> <actor>
    if [[ ${arg1:-} =~ $sha_re ]]; then target=prod; sha=$arg1; actor=${arg2:-ci}; else target=${arg1:-}; sha=${arg2:-}; actor=${arg3:-ci}; fi
    [[ $target =~ $target_re && $sha =~ $sha_re && $actor =~ $word_re ]] || { echo "bad arguments"; exit 2; }
    dir="$BASE/incoming/$sha"; rm -rf "$dir"; mkdir -p "$dir"
    tar xzf - -C "$dir" --no-same-owner --no-same-permissions
    exec sudo "$BASE/bin/deploy.sh" "$target" "$sha" "$actor" ;;
  rollback)
    # rollback <prod|uat> <backup-file> <actor>
    [[ ${arg1:-} =~ $target_re && ${arg2:-} =~ $word_re && ${arg3:-ci} =~ $word_re ]] || { echo "bad arguments"; exit 2; }
    exec sudo "$BASE/bin/deploy.sh" --rollback "$arg1" "$arg2" "${arg3:-ci}" ;;
  verify)
    [[ ${arg1:-prod} =~ $target_re ]] || { echo "bad arguments"; exit 2; }
    exec sudo "$BASE/bin/verify.sh" "${arg1:-prod}" ;;
  history)
    tail -n 30 "$BASE/history.jsonl"; echo
    echo "current prod: $(cat $BASE/CURRENT 2>/dev/null || echo none)"; echo "current uat:  $(cat $BASE/CURRENT.uat 2>/dev/null || echo none)"
    echo "backups:"; sudo "$BASE/bin/deploy.sh" --list | head -15 ;;
  *) echo "not allowed: [${verb:-}]"; exit 2 ;;
esac
