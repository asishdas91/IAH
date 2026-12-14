# InvestAwareHub

Monorepo: `backend/` (Node API), `web/` (React portal), `nse_integration/` (Python NSE gateway), `deploy/` (CI/CD tooling).
Git is the single source of truth. Nothing is ever edited by hand on the server or copied by FileZilla again.

## How a change reaches the server
1. Work happens on a branch (by you or by Claude) -> Pull Request.
2. **CI** runs automatically on the PR: no-secrets check, Node syntax + tests, portal build, gateway tests, and a simulated-server test of the deployment scripts.
3. Merge to `main` -> **Deploy** workflow: CI again, build the portal, package, send to the server over SSH.
4. On the server `deploy.sh`: backs up the current code -> syncs files -> installs dependencies only if lock files changed -> restarts services -> health-checks both -> **automatically restores the previous version if anything fails**.
5. Every deployment is recorded three ways: the GitHub Actions run + `production` environment history, a git tag `deploy-YYYYMMDD-HHMM-<sha>`, and `/opt/iah-deploy/history.jsonl` on the server.

## Never in Git, never overwritten by a deploy
`.env*` (except `.env.example`), `*.key`, `*.pem`, `.vault.key`, `*.db`, `data/`, `logs/`, `uploads/`, `node_modules/`, backups.
CI fails if any of these are tracked. Backups taken by deployments contain code only.

## Day-to-day
| I want to | Do |
|---|---|
| Ship a change | merge a PR to `main` |
| See deployment history | GitHub > Actions > Deploy, or Actions > Deploy > Run workflow > `history` |
| Check the server has not drifted from Git | Run workflow > `verify` (lists MODIFIED / MISSING / EXTRA files) |
| Undo a bad release | Run workflow > `rollback`, backup name from `history` (or `git revert` + merge, which is cleaner) |
| Change a secret | edit the `.env` on the server, restart the service. Secrets are not deployed. |

Database changes: the backend applies additive migrations at start-up. Rollback restores code only, so write migrations that old code can live with.
