# InvestAwareHub - Project Setup Log

Purpose: a record of every step that worked, so a teammate can rebuild the setup from scratch.
Rules: add a step only after it succeeded (date it). Never write passwords, keys, tokens or .env contents here.

## 1. Overview
| Part | Where | Notes |
|---|---|---|
| Code | GitHub private repo asishdas91/IAH | work on a branch, open a PR, merge when CI is green |
| Server | one VPS (Ubuntu), nginx + Node + Python + PostgreSQL | |
| PROD | https://app.investawarehub.com | NSE production, real clients |
| UAT | https://uat.investawarehub.com | NSE UAT only, orange banner, own database |
| Deploy | GitHub Actions workflow "Deploy" | push to main -> CI -> build -> UAT (auto) -> PROD (approval click) |

Server folders: PROD backend /var/www/mf_app/backend, web /var/www/mf_app/web, gateway /root/nse_integration.
UAT: /var/www/mf_app_uat/..., /root/nse_integration_uat. Deploy tooling: /opt/iah-deploy (bin/, config.env, config.uat.env, backups/, history.jsonl).

## 2. Completed steps (in order)
1. DONE 2026-12-14  Repo created; .gitignore keeps .env, keys, databases, logs, uploads out of Git; .gitattributes forces LF line endings.
2. DONE 2026-12-14  CI workflow (hygiene, backend, web, gateway checks) and branch rule on main.
3. DONE 2026-12-14  Read-only server snapshot taken and compared with the repo (server matched).
4. DONE 2026-12-15  Server deploy tooling installed (deploy user, forced SSH command, backups, history, auto-rollback).
5. DONE 2026-12-15  GitHub secrets: DEPLOY_HOST, DEPLOY_USER, DEPLOY_KNOWN_HOSTS (real IP + ssh-ed25519 key), DEPLOY_SSH_KEY. Environment `production` has a required reviewer.
6. DONE 2026-12-15  HTTPS on app.investawarehub.com (certbot). Old unrelated "platform" app backed up to /root/old_platform_backup, then removed.
7. DONE 2026-12-15  PR #2: UAT environment + target-aware deploy merged.
8. DONE 2026-12-15  New deploy scripts installed on the server by hand (first time only, see Lessons): copy /root/deploy/bin/*.sh to /opt/iah-deploy/bin, chmod 755.
9. DONE 2026-12-15  `bash /root/deploy/uat_setup.sh`: UAT database (schema only), settings with new secrets, services mf-backend-uat and nse-gateway-uat, nginx site, UAT NSE credentials only.
10. DONE 2026-12-16 PR #3: gateway requirements fixed (cryptography). UAT deploy succeeded, then PROD deploy approved: both report version 1.3.0 at /api/health (environment UAT / PROD).
11. DONE 2026-12-16 UAT Super Admin created; https://uat.investawarehub.com shows the orange UAT banner.
12. DONE 2026-12-16 Scheduled jobs (root crontab, server time IST): 02:00 database backup (/root/iah_db_backup.sh, kept 14 days in /root/db_backups), 02:30 gateway data backup, 06:30 scheme sync, 22:30 NAV sync. Manual scheme sync returned 13,988 records.
13. DONE 2026-12-16 Two Super Admin accounts kept on purpose (both are used).
14. DONE 2026-12-16 PR #4 merged; deploy #11 went through UAT then PROD. Scheme sync classifies all 13,988 schemes (DIRECT 0, REGULAR 13,988, UNKNOWN 0).
15. DONE 2026-12-16 Setup log and UAT label fix in the repo. NEXT: run docs/UAT_TEST_SHEET.md on UAT.

## 3. Everyday workflow
1. `git checkout main && git pull && git checkout -b my-change`; edit; `git add -A`; check `git status` shows only your files; commit; `git push -u origin my-change`.
2. Open the PR, wait for 4 green checks, merge.
3. The merge deploys to UAT automatically. Test on UAT.
4. In Actions open the run and click Review deployments -> Approve to release to PROD.
5. Problem? Actions -> Deploy -> Run workflow -> action rollback (target + backup name), verify, or history.

## 4. Lessons learned (read before changing the pipeline)
- Scripts uploaded from Windows get CRLF line endings. On the server run: sed -i 's/\r$//' <files>.
- Required status checks on the branch rule must match the names GitHub reports (hygiene, backend, web, gateway).
- The pipeline cannot update its own deploy scripts. If deploy/bin/*.sh change, copy them to /opt/iah-deploy/bin on the server once.
- requirements.txt must list every Python import (cryptography was missing; PROD worked only because it was installed by hand).
- Copy files into the repo folder only from the latest zip; copying an old folder over it overwrites newer files.
- Never commit stray folders (e.g. deploy/backup); always read `git status` before committing.
- Deploy leftovers after a crash: /opt/iah-deploy/deploy.lock and CURRENT.<target>.pending can be removed when no deploy is running.

## 5. Never commit
.env files, *.key, .vault.key, *.db, data/, logs/, uploads/, node_modules.

## 6. Open items
- Daily jobs: confirm the first automatic runs in /root/nse_integration/logs/cron_sync.log.
- Move .vault.key out of the data/ folder before backups leave the server.
- Mask PAN/bank details in the audit log; real penny-drop provider; EUIN/ARN checks on orders.
- Installable per-partner package, hub (licences, health), mobile app (see roadmap).
- Optional: stop MariaDB (unused); upgrade GitHub plan so branch protection is enforced.
