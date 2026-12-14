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
out=$($IAH_BASE/bin/deploy.sh $A tester 2>&1); rc=$?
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
out=$($IAH_BASE/bin/deploy.sh $B tester 2>&1); rc=$?
ok "unhealthy release fails" "[ $rc = 1 ]"
rm $IAH_BASE/unhealthy
ok "auto-rollback restored previous code" "[ \"\$(head -1 $T/srv/backend/src/marker.txt)\" = v1 ]"
ok "CURRENT unchanged after failure" "[ \"\$(cat $IAH_BASE/CURRENT)\" = $A ]"
ok "secrets still intact after rollback" "grep -q do-not-touch $T/srv/backend/.env"
ok "failure logged" "grep -q FAILED_ROLLED_BACK $IAH_BASE/history.jsonl"

touch $IAH_BASE/fail_restart; mkrelease $C v3
out=$($IAH_BASE/bin/deploy.sh $C tester 2>&1); rc=$?
rm $IAH_BASE/fail_restart
ok "failed restart also rolls back" "[ $rc = 1 ] && [ \"\$(head -1 $T/srv/backend/src/marker.txt)\" = v1 ]"

mkrelease $B v2
out=$($IAH_BASE/bin/deploy.sh $B tester 2>&1); rc=$?
ok "good second deploy" "[ $rc = 0 ] && [ \"\$(cat $T/srv/backend/src/marker.txt)\" = v2 ]"
bk=$(ls -1t $IAH_BASE/backups | grep -v v | tail -1 || true)
first=$(ls -1t $IAH_BASE/backups | head -1)
out=$($IAH_BASE/bin/deploy.sh --rollback $first tester 2>&1); rc=$?; echo "$out" | tail -5
ok "manual rollback works" "[ $rc = 0 ] && [ \"\$(head -1 $T/srv/backend/src/marker.txt)\" = v1 ]"
bash -c "rm -rf $IAH_BASE/incoming/$C"; mkdir -p $IAH_BASE/incoming/bad; 
out=$($IAH_BASE/bin/deploy.sh $(printf 'd%.0s' $(seq 40)) tester 2>&1); rc=$?
ok "incomplete release rejected" "[ $rc = 5 ]"
echo; echo "$pass passed, $fail failed"; [ $fail = 0 ]
