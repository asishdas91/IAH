# One-time setup (about 30 minutes)

## A. GitHub
1. Create a **private** empty repository (no README) on your GitHub account.
2. Unzip the kit, `cd` into it, then:
   ```
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```
3. Settings > Environments > New environment **production**. Tick *Required reviewers* and add yourself (a click-to-approve gate before every deploy). Optional but recommended.
4. Settings > Branches > protect `main`: require a pull request and the CI checks to pass.

## B. Server
5. Make the server match Git first (once):
   ```
   bash deploy/capture_server.sh
   ```
   Check `possible_hardcoded_credentials.txt` inside `/root/iah_server_snapshot.tgz` is empty, then send me that file. I will diff it against the repo and fold any server-only fixes into Git before the first deploy. (It contains code and config text only; env files are reduced to variable names.)
6. Upload the `deploy/` folder to the server (last time you use FileZilla) and run:
   ```
   bash deploy/server_setup.sh
   ```
   It prints the exact values for the GitHub secrets. Fix `/opt/iah-deploy/config.env` if a path or service name differs.
7. In GitHub, environment **production** > Secrets: `DEPLOY_HOST`, `DEPLOY_USER` (= deploy), `DEPLOY_KNOWN_HOSTS`, `DEPLOY_SSH_KEY`, and optionally `DEPLOY_PORT`. Then delete the private key file from the server (`shred -u /opt/iah-deploy/ci_key`).
8. If your firewall limits SSH, allow GitHub Actions to reach the SSH port (or tell me and I will switch to a self-hosted runner on the VPS).

## C. First deployment
9. On the server, preview what the first deploy would change or delete, without changing anything (after the first Actions run has uploaded a release, or run Actions > Deploy with an environment approval and read the log):
   `sudo /opt/iah-deploy/bin/deploy.sh --dry-run <commit-sha>`
10. Run Actions > Deploy > `deploy`. Then run `verify`: it should say "No differences in tracked files."
