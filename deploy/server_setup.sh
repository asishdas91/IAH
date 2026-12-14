#!/bin/bash
# ONE-TIME setup on the VPS. Run as root from the folder that contains this kit:  bash server_setup.sh
# Creates a locked-down 'deploy' user whose only ability is to run the deployment scripts.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
KIT=$(cd "$(dirname "$0")" && pwd)
BASE=/opt/iah-deploy
command -v rsync >/dev/null || apt-get install -y rsync
id deploy >/dev/null 2>&1 || adduser --disabled-password --gecos "" deploy
mkdir -p $BASE/{bin,incoming,backups}
chown -R deploy:deploy $BASE/incoming; chmod 755 $BASE; chmod 700 $BASE/backups
install -m 755 $KIT/bin/deploy.sh $KIT/bin/verify.sh $KIT/bin/receive.sh $BASE/bin/
[ -f $BASE/config.env ] || install -m 644 $KIT/server-config.example $BASE/config.env
touch $BASE/history.jsonl; chmod 644 $BASE/history.jsonl
# deploy may run exactly these two scripts as root, nothing else
cat > /etc/sudoers.d/iah-deploy <<X
deploy ALL=(root) NOPASSWD: $BASE/bin/deploy.sh, $BASE/bin/verify.sh
X
chmod 440 /etc/sudoers.d/iah-deploy; visudo -cf /etc/sudoers.d/iah-deploy

# key pair for GitHub Actions: private half goes into the GitHub secret, public half is locked to receive.sh
if [ ! -f $BASE/ci_key ]; then ssh-keygen -t ed25519 -N "" -C "iah-ci" -f $BASE/ci_key >/dev/null; fi
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
echo "command=\"$BASE/bin/receive.sh\",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty $(cat $BASE/ci_key.pub)" > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys; chmod 600 /home/deploy/.ssh/authorized_keys

echo
echo "=== Check these paths/services in $BASE/config.env match your server ==="; cat $BASE/config.env | grep -v '^#'
for s in mf-backend nse-gateway; do systemctl is-active $s >/dev/null 2>&1 && echo "service $s: active" || echo "service $s: NOT FOUND/INACTIVE - fix config.env"; done
echo
echo "=== GitHub secrets to add (Settings > Secrets and variables > Actions, environment 'production') ==="
echo "DEPLOY_HOST        = this server's IP or hostname"
echo "DEPLOY_USER        = deploy"
echo "DEPLOY_KNOWN_HOSTS = (the line below)"; ssh-keyscan -t ed25519 localhost 2>/dev/null | sed 's/^localhost/YOUR_SERVER_IP_OR_HOSTNAME/'
echo "DEPLOY_SSH_KEY     = contents of $BASE/ci_key   (print with: cat $BASE/ci_key  - paste into GitHub, then run: shred -u $BASE/ci_key)"
