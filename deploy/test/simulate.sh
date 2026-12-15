#!/bin/bash
# Exercises deploy.sh / verify.sh against a throw-away fake server. No root, no real services.
set -u
HERE=$(cd "$(dirname "$0")/../.." && pwd)
T=$(mktemp -d); trap 'kill $HP1 $HP2 2>/dev/null; rm -rf "$T"' EXIT
export IAH_BASE=$T/iah SYSTEMCTL=$T/fakectl
mkdir -p $IAH_BASE/{bin,incoming} $T/srv/{backend,web,nse_integration}
pass=0; fail=0; ok(){ if eval "$2"; then echo "PASS $1"; pass=$((pass+1)); else echo "FAIL $1"; fail=$((fail+1)); fi; }

# fake services: health endpoints answer only while the flag files exist
cat > $T/fakectl <<'X'
#!/bin/bash
[ -f "$IAH_BASE/fail_restart" ] && [ "$2" = "fake-backend" ] && exit 1
exit 0
X
chmod +x $T/fakectl
python3 - <<'PY' &
import http.server, os, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        bad = os.path.exists(os.environ["IAH_BASE"] + "/unhealthy")
        self.send_response(503 if bad else 200); self.end_headers(); self.wfile.write(b"ok")
    def log_message(self,*a): pass
http.server.HTTPServer(("127.0.0.1", 18765), H).serve_forever()
PY
HP1=$!; HP2=$HP1; sleep 1
cat > $IAH_BASE/config.env <<X
APP_BACKEND=$T/srv/backend
APP_WEB=$T/srv/web
APP_GATEWAY=$T/srv/nse_integration
BACKEND_SERVICE=fake-backend
GATEWAY_SERVICE=fake-gateway
GATEWAY_PYTHON=python3
BACKEND_HEALTH=http://127.0.0.1:18765/
GATEWAY_HEALTH=http://127.0.0.1:18765/
RSYNC_DELETE=yes
KEEP_BACKUPS=3
X
cp $HERE/deploy/bin/*.sh $IAH_BASE/bin/

# pre-existing "server" with secrets, data and a stray file
echo "JWT_SECRET=do-not-touch" > $T/srv/backend/.env; echo SECRETKEY > $T/srv/nse_integration/.env
mkdir -p $T/srv/nse_integration/data $T/srv/backend/node_modules/x $T/srv/backend/uploads
echo vault > $T/srv/nse_integration/data/.vault.key; echo db > $T/srv/nse_integration/data/platform.db; echo up > $T/srv/backend/uploads/a.pdf
echo stray > $T/srv/backend/old_hotfix.js

mkrelease(){ # $1=sha  $2=marker text written into backend/src/marker.txt
  local r=$T/rel_$1; rm -rf $r; mkdir -p $r
  for d in backend web nse_integration; do (cd $HERE && tar cf - --exclude=node_modules --exclude=__pycache__ --exclude=dist --exclude=tests $d) | tar xf - -C $r; done
  mkdir -p $r/web/dist $r/deploy; echo "<html>$2</html>" > $r/web/dist/index.html; echo "$2" > $r/backend/src/marker.txt
  cp -r $HERE/deploy/bin $r/deploy/
  (cd $r && find backend web nse_integration -type f ! -path '*/dist/*' -print0 | sort -z | xargs -0 sha256sum > MANIFEST.sha256)
  mkdir -p $IAH_BASE/incoming/$1; tar cf - -C $r . | tar xf - -C $IAH_BASE/incoming/$1
}
A=$(printf 'a%.0s' $(seq 40)); B=$(printf 'b%.0s' $(seq 40)); C=$(printf 'c%.0s' $(seq 40))

mkrelease $A v1
out=$($IAH_BASE/bin/deploy.sh prod $A tester 2>&1); rc=$?
ok "first deploy succeeds" "[ $rc = 0 ]"
ok "CURRENT points at new commit" "[ \"\$(cat $IAH_BASE/CURRENT)\" = $A ]"
ok "code arrived" "[ \"\$(cat $T/srv/backend/src/marker.txt)\" = v1 ]"
ok "web dist arrived" "grep -q v1 $T/srv/web/dist/index.html"
ok ".env files untouched" "grep -q do-not-touch $T/srv/backend/.env && grep -q SECRETKEY $T/srv/nse_integration/.env"
ok "vault key + db untouched" "[ -f $T/srv/nse_integration/data/.vault.key ] && [ -f $T/srv/nse_integration/data/platform.db ]"
ok "uploads untouched" "[ -f $T/srv/backend/uploads/a.pdf ]"
ok "stray server-only file removed (server == Git)" "[ ! -e $T/srv/backend/old_hotfix.js ]"
ok "backup holds no secrets" "! tar tzf $IAH_BASE/backups/*.tgz | grep -qE '\.env|\.key|\.db'"
ok "history logged SUCCESS" "grep -q '\"status\":\"SUCCESS\"' $IAH_BASE/history.jsonl"
v0=$($IAH_BASE/bin/verify.sh); echo "$v0" | head -5; ok "verify: clean" "echo \"\$v0\" | grep -q \"No differences\""

echo "hotfix" >> $T/srv/backend/src/marker.txt; echo x > $T/srv/backend/src/extra.js
v=$($IAH_BASE/bin/verify.sh)
ok "verify detects modified file" "echo \"\$v\" | grep -q 'MODIFIED  backend/src/marker.txt'"
ok "verify detects extra file" "echo \"\$v\" | grep -q 'EXTRA     backend/src/extra.js'"

mkrelease $B v2; touch $IAH_BASE/unhealthy
out=$($IAH_BASE/bin/deploy.sh prod $B tester 2>&1); rc=$?
ok "unhealthy release fails" "[ $rc = 1 ]"
rm $IAH_BASE/unhealthy
ok "auto-rollback restored previous code" "[ \"\$(head -1 $T/srv/backend/src/marker.txt)\" = v1 ]"
ok "CURRENT unchanged after failure" "[ \"\$(cat $IAH_BASE/CURRENT)\" = $A ]"
ok "secrets still intact after rollback" "grep -q do-not-touch $T/srv/backend/.env"
ok "failure logged" "grep -q FAILED_ROLLED_BACK $IAH_BASE/history.jsonl"

touch $IAH_BASE/fail_restart; mkrelease $C v3
out=$($IAH_BASE/bin/deploy.sh prod $C tester 2>&1); rc=$?
rm $IAH_BASE/fail_restart
ok "failed restart also rolls back" "[ $rc = 1 ] && [ \"\$(head -1 $T/srv/backend/src/marker.txt)\" = v1 ]"

mkrelease $B v2
out=$($IAH_BASE/bin/deploy.sh prod $B tester 2>&1); rc=$?
ok "good second deploy" "[ $rc = 0 ] && [ \"\$(cat $T/srv/backend/src/marker.txt)\" = v2 ]"
bk=$(ls -1t $IAH_BASE/backups | grep -v v | tail -1 || true)
first=$(ls -1t $IAH_BASE/backups | head -1)
out=$($IAH_BASE/bin/deploy.sh --rollback prod $first tester 2>&1); rc=$?; echo "$out" | tail -5
ok "manual rollback works" "[ $rc = 0 ] && [ \"\$(head -1 $T/srv/backend/src/marker.txt)\" = v1 ]"
bash -c "rm -rf $IAH_BASE/incoming/$C"; mkdir -p $IAH_BASE/incoming/bad; 
out=$($IAH_BASE/bin/deploy.sh prod $(printf 'd%.0s' $(seq 40)) tester 2>&1); rc=$?
ok "incomplete release rejected" "[ $rc = 5 ]"

# ---------------- second target (uat) lives beside prod ----------------
mkdir -p $T/srv_uat/{backend,web,nse_integration}
echo "JWT_SECRET=uat-secret" > $T/srv_uat/backend/.env
cat > $IAH_BASE/config.uat.env <<X
APP_BACKEND=$T/srv_uat/backend
APP_WEB=$T/srv_uat/web
APP_GATEWAY=$T/srv_uat/nse_integration
BACKEND_SERVICE=fake-backend-uat
GATEWAY_SERVICE=fake-gateway-uat
GATEWAY_PYTHON=python3
BACKEND_HEALTH=http://127.0.0.1:18765/
GATEWAY_HEALTH=http://127.0.0.1:18765/
RSYNC_DELETE=yes
KEEP_BACKUPS=3
X
prodmark=$(cat $T/srv/backend/src/marker.txt); prodcur=$(cat $IAH_BASE/CURRENT)
mkrelease $C v3
out=$($IAH_BASE/bin/deploy.sh uat $C tester 2>&1); rc=$?
ok "uat deploy succeeds" "[ $rc = 0 ] && [ \"\$(cat $T/srv_uat/backend/src/marker.txt)\" = v3 ]"
ok "uat has its own CURRENT.uat" "[ \"\$(cat $IAH_BASE/CURRENT.uat)\" = $C ]"
ok "prod code and CURRENT untouched by uat deploy" "[ \"\$(cat $T/srv/backend/src/marker.txt)\" = \"$prodmark\" ] && [ \"\$(cat $IAH_BASE/CURRENT)\" = \"$prodcur\" ]"
ok "uat .env untouched" "grep -q uat-secret $T/srv_uat/backend/.env"
ok "uat verify clean" "$IAH_BASE/bin/verify.sh uat | grep -q 'No differences'"
ok "history records target" "grep -q '\"target\":\"uat\"' $IAH_BASE/history.jsonl && grep -q '\"target\":\"prod\"' $IAH_BASE/history.jsonl"
ubk=$(ls -1t $IAH_BASE/backups | grep '^uat_' | head -1); pbk=$(ls -1t $IAH_BASE/backups | grep -v '^uat_' | head -1)
$IAH_BASE/bin/deploy.sh --rollback uat $pbk tester >/dev/null 2>&1; ok "uat refuses a prod backup" "[ $? = 4 ]"
$IAH_BASE/bin/deploy.sh --rollback prod $ubk tester >/dev/null 2>&1; ok "prod refuses a uat backup" "[ $? = 4 ]"
$IAH_BASE/bin/deploy.sh --rollback prod ../etc/passwd tester >/dev/null 2>&1; ok "rollback refuses path tricks" "[ $? = 4 ]"
$IAH_BASE/bin/deploy.sh staging $C tester >/dev/null 2>&1; ok "unknown target refused" "[ $? = 2 ]"
mv $IAH_BASE/config.uat.env $IAH_BASE/x.env; $IAH_BASE/bin/deploy.sh uat $C tester >/dev/null 2>&1; ok "target that is not set up is refused" "[ $? = 2 ]"; mv $IAH_BASE/x.env $IAH_BASE/config.uat.env

# restore must not depend on dependency installs
mkrelease $B v2; mkdir -p $IAH_BASE/incoming/$B
printf '{"name":"x","lockfileVersion":3,"requires":true,"packages":{}}' > $T/rel_$B/backend/package-lock.json   # unchanged shape
rm -rf $IAH_BASE/incoming/$B; mkdir -p $IAH_BASE/incoming/$B; tar cf - -C $T/rel_$B . | tar xf - -C $IAH_BASE/incoming/$B
echo "bad-lock" > $IAH_BASE/incoming/$B/backend/package-lock.json
out=$($IAH_BASE/bin/deploy.sh uat $B tester 2>&1); rc=$?
ok "broken dependency install fails the deploy" "[ $rc = 1 ]"
ok "...and the restore still put the old code back and was healthy" "echo \"\$out\" | grep -q 'previous version restored and healthy' && [ \"\$(head -1 $T/srv_uat/backend/src/marker.txt)\" = v3 ]"

# the forced-command gate
RX=$HERE/deploy/bin/receive.sh
r(){ SSH_ORIGINAL_COMMAND="$1" bash $RX </dev/null 2>&1; }
ok "gate: unknown verb refused" "r 'evil rm -rf /' | grep -q 'not allowed'"
ok "gate: bad target refused" "r 'deploy staging $A ci' | grep -q 'bad arguments'"
ok "gate: bad sha refused" "r 'deploy uat nothex ci' | grep -q 'bad arguments'"
ok "gate: path in rollback refused" "r 'rollback prod ../x ci' | grep -q 'bad arguments'"
ok "gate: bad verify target refused" "r 'verify foo' | grep -q 'bad arguments'"
ok "gate: empty command refused" "r '' | grep -q 'not allowed'"
echo; echo "$pass passed, $fail failed"; [ $fail = 0 ]
