# UAT environment

UAT is a second copy of the application on the same VPS, wired to **NSE UAT**, with its own database, secrets, ports and data.
Production credentials never enter UAT: `uat_setup.sh` copies the gateway `.env` **without** any `PROD_*` lines.

| | Production | UAT |
|---|---|---|
| URL | app.investawarehub.com | uat.investawarehub.com |
| backend / gateway ports | 5000 / 8001 | 5100 / 8101 |
| code | /var/www/mf_app, /root/nse_integration | /var/www/mf_app_uat, /root/nse_integration_uat |
| database | existing | `mf_uat` (schema only, no client data) |
| services | mf-backend, nse-gateway | mf-backend-uat, nse-gateway-uat |
| NSE | PROD | UAT |

## Release flow
merge to `main` -> CI -> build once -> **auto-deploy to UAT** -> you test -> **approve** -> same build to production.

## One-time steps
1. Bootstrap (once): the server still has the old deploy scripts. After merging, run Actions > Deploy > Run workflow with
   target **prod**, action **deploy**. That installs the new scripts.
2. On the server: `bash /root/deploy/uat_setup.sh` (upload the updated `deploy/` folder first).
3. Actions > Deploy > Run workflow, target **uat**, action **deploy**.
4. Create the UAT Super Admin (command printed by the script).
5. Sync the UAT scheme list once, so the order desk has schemes:
   `cd /root/nse_integration_uat && set -a && . ./.env && set +a && venv/bin/python -c "from config.settings import get_house_credentials as g; from services.scheme_master import sync_master_from_nse as s; print(s(g('UAT'),'SCH'))"`

## Safety notes
- UAT testing uses NSE UAT only; no real money moves. Test client data in UAT stays in UAT.
- UAT is excluded from search engines (`X-Robots-Tag: noindex`).
- Rollback and verify work per target: Actions > Deploy > Run workflow > target uat|prod.
