#!/bin/bash
# ONE-TIME setup of the UAT environment beside production, on the same VPS. Run as root:  bash uat_setup.sh
# Creates: separate Postgres database + role, separate backend and gateway (own ports, own secrets, NSE UAT credentials only),
# systemd units, an nginx site for uat.investawarehub.com (existing certificate), and the deploy config for target "uat".
# Production is only read from (its .env, its database schema) and is never modified.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
KIT=$(cd "$(dirname "$0")" && pwd)
BASE=/opt/iah-deploy
HOST=uat.investawarehub.com
PROD_BE=/var/www/mf_app/backend; PROD_GW=/root/nse_integration
UAT_BE=/var/www/mf_app_uat/backend; UAT_WEB=/var/www/mf_app_uat/web; UAT_GW=/root/nse_integration_uat
BE_PORT=5100; GW_PORT=8101

[ -f $PROD_BE/.env ] && [ -f $PROD_GW/.env ] || { echo "cannot find the production .env files"; exit 1; }
[ -d $BASE/bin ] || { echo "run server_setup.sh first"; exit 1; }
[ -f /etc/letsencrypt/live/$HOST/fullchain.pem ] || { echo "no certificate for $HOST yet (certbot --nginx -d $HOST)"; exit 1; }
for p in $BE_PORT $GW_PORT; do ss -tln | grep -q ":$p " && { echo "port $p is already in use"; exit 1; }; done

echo ">> directories"
mkdir -p $UAT_BE $UAT_WEB $UAT_GW

echo ">> database (schema only - no client data is copied from production)"
PROD_URL=$(grep -E '^DATABASE_URL=' $PROD_BE/.env | cut -d= -f2-)
[ -n "$PROD_URL" ] || { echo "DATABASE_URL missing in production .env"; exit 1; }
DBPW=$(openssl rand -hex 16)
if su postgres -s /bin/bash -c "psql -tAc \"select 1 from pg_roles where rolname='mf_uat'\"" | grep -q 1; then
  echo "   role mf_uat exists - leaving the database as it is"; NEWDB=no
else
  su postgres -s /bin/bash -c "psql -v ON_ERROR_STOP=1 -c \"CREATE ROLE mf_uat LOGIN PASSWORD '$DBPW'\" -c 'CREATE DATABASE mf_uat OWNER mf_uat'" >/dev/null
  pg_dump --schema-only --no-owner --no-privileges "$PROD_URL" > /root/.uat_schema.sql
  PGPASSWORD=$DBPW psql -q -v ON_ERROR_STOP=0 -h 127.0.0.1 -U mf_uat -d mf_uat -f /root/.uat_schema.sql >/dev/null 2>/root/.uat_schema.err || true
  rm -f /root/.uat_schema.sql
  echo "   schema loaded ($(grep -c -i error /root/.uat_schema.err 2>/dev/null || echo 0) messages in /root/.uat_schema.err - harmless ones such as 'already exists' are normal)"
  NEWDB=yes
fi

GWSECRET=$(openssl rand -hex 32)
if [ ! -f $UAT_BE/.env ]; then
  echo ">> backend .env (new secrets, written with mode 600, never printed)"
  [ "$NEWDB" = yes ] || { echo "database exists but $UAT_BE/.env does not - fix by hand"; exit 1; }
  umask 077
  cat > $UAT_BE/.env <<X
PORT=$BE_PORT
NODE_ENV=production
APP_ENV=UAT
DATABASE_URL=postgres://mf_uat:$DBPW@127.0.0.1:5432/mf_uat
JWT_SECRET=$(openssl rand -hex 32)
NSE_GATEWAY_URL=http://127.0.0.1:$GW_PORT
NSE_GATEWAY_SECRET=$GWSECRET
X
  umask 022
fi
if [ ! -f $UAT_GW/.env ]; then
  echo ">> gateway .env: NSE UAT credentials only. Production credentials are NOT copied."
  umask 077
  { grep -vE '^(PROD_|ENVIRONMENT=|INTERNAL_API_SECRET=|GATEWAY_PORT=)' $PROD_GW/.env || true
    echo "ENVIRONMENT=UAT"; echo "GATEWAY_PORT=$GW_PORT"
    echo "INTERNAL_API_SECRET=$(grep -E '^NSE_GATEWAY_SECRET=' $UAT_BE/.env | cut -d= -f2-)"; } > $UAT_GW/.env
  umask 022
  grep -q '^PROD_' $UAT_GW/.env && { echo "refusing: production credentials ended up in the UAT gateway"; rm -f $UAT_GW/.env; exit 1; }
fi
[ -x $UAT_GW/venv/bin/python ] || { echo ">> gateway virtualenv"; $PROD_GW/venv/bin/python -m venv $UAT_GW/venv; }

echo ">> systemd units"
sed -e "s#/var/www/mf_app/backend#$UAT_BE#g" -e 's#nse-gateway.service#nse-gateway-uat.service#g' -e 's#MF_APP Commercial Node.js Backend#MF_APP Backend (UAT)#' /etc/systemd/system/mf-backend.service > /etc/systemd/system/mf-backend-uat.service
sed -e "s#/root/nse_integration#$UAT_GW#g" -e 's#NSE NMF II Multi-Tenant Execution Gateway#NSE NMF II Gateway (UAT)#' /etc/systemd/system/nse-gateway.service > /etc/systemd/system/nse-gateway-uat.service
systemctl daemon-reload; systemctl enable mf-backend-uat nse-gateway-uat >/dev/null 2>&1

echo ">> nginx"
SITE=/etc/nginx/sites-available/iah_uat
cat > $SITE <<X
server {
    server_name $HOST;
    root $UAT_WEB/dist;
    index index.html;
    client_max_body_size 15m;
    add_header X-Robots-Tag "noindex, nofollow" always;
    location /api/ {
        proxy_pass http://127.0.0.1:$BE_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
    location / { try_files \$uri \$uri/ /index.html; }
    listen [::]:443 ssl ipv6only=on;
    listen 443 ssl;
    ssl_certificate /etc/letsencrypt/live/$HOST/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$HOST/privkey.pem;
    include /etc/letsencrypt/options-ssl-nginx.conf;
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;
}
server {
    listen 80;
    listen [::]:80;
    server_name $HOST;
    return 301 https://\$host\$request_uri;
}
X
OLD=/etc/nginx/sites-enabled/platform_uat
[ -e $OLD ] && mv $OLD /root/platform_uat.site.disabled
ln -sf $SITE /etc/nginx/sites-enabled/iah_uat
if nginx -t 2>/root/.nginx_test.err; then systemctl reload nginx; echo "   nginx reloaded"
else echo "nginx test FAILED - reverting"; cat /root/.nginx_test.err; rm -f /etc/nginx/sites-enabled/iah_uat; [ -e /root/platform_uat.site.disabled ] && mv /root/platform_uat.site.disabled $OLD; exit 1; fi

echo ">> deploy config for target uat"
[ -f $BASE/config.uat.env ] || install -m 644 $KIT/server-config.uat.example $BASE/config.uat.env

cat <<X

UAT is prepared but has no code yet. Next:
  1. Merge the pull request, or in GitHub run Actions > Deploy > Run workflow (target uat, action deploy).
  2. Create the UAT Super Admin:  cd $UAT_BE && node scripts/create_super_admin.js "Your Name" you@example.com
  3. Open https://$HOST - you should see the orange UAT banner.
  4. UAT needs its own scheme list: after the first deploy, sync schemes once in UAT (see UAT_SETUP.md).
X
