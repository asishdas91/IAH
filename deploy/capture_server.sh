#!/bin/bash
# Read-only. Packs the server's CODE and CONFIG TEXT so it can be compared with Git. Excludes .env, keys, databases, logs, data, node_modules.
# Env files are reduced to variable NAMES only. Run as root:  bash capture_server.sh   -> /root/iah_server_snapshot.tgz
set -u
OUT=/root/iah_server_snapshot; rm -rf $OUT $OUT.tgz; mkdir -p $OUT
EXC=(--exclude=node_modules --exclude=data --exclude=logs --exclude=backups --exclude=uploads --exclude=__pycache__ --exclude='*.pyc' --exclude=.env --exclude='.env.*' --exclude='*.db' --exclude='*.key' --exclude='*.pem' --exclude=venv --exclude=.venv --exclude='*.jsonl' --exclude='*.tgz' --exclude='*.zip')
tar cf - "${EXC[@]}" -C /var/www/mf_app backend web 2>/dev/null | tar xf - -C $OUT
mkdir -p $OUT/nse_integration && tar cf - "${EXC[@]}" -C /root/nse_integration . 2>/dev/null | tar xf - -C $OUT/nse_integration
mkdir -p $OUT/_config
cp /etc/systemd/system/mf-backend.service /etc/systemd/system/nse-gateway.service $OUT/_config/ 2>/dev/null
cp -rL /etc/nginx/sites-enabled $OUT/_config/nginx-sites-enabled 2>/dev/null; cp -L /etc/nginx/nginx.conf $OUT/_config/ 2>/dev/null
for e in /var/www/mf_app/backend/.env /root/nse_integration/.env; do [ -f $e ] && sed -E 's/^([A-Za-z_][A-Za-z0-9_]*)=.*/\1=<hidden>/' $e > "$OUT/_config/$(echo $e | tr '/' '_').names"; done
crontab -l > $OUT/_config/root.crontab 2>/dev/null
# anything that still looks like a credential inside the code files is flagged, not copied blindly
grep -rInE '(secret|password|api_key)[A-Za-z_]*[ ]*[:=][ ]*["'"'"'][A-Za-z0-9+/=_-]{16,}' $OUT --include='*' 2>/dev/null | cut -c1-120 > $OUT/_config/possible_hardcoded_credentials.txt
tar czf $OUT.tgz -C /root iah_server_snapshot; rm -rf $OUT
echo "Created $OUT.tgz ($(du -h $OUT.tgz | cut -f1)). Open possible_hardcoded_credentials.txt inside it before sharing: it must be empty."
