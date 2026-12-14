#!/bin/bash
# Fails if a tracked file looks like a secret or runtime data. Run in CI and before pushing.
bad=$(git ls-files | grep -E '(^|/)\.env($|\.)|\.key$|\.pem$|\.db$|\.sqlite$|nse_audit|\.vault|(^|/)data/|(^|/)logs/|\.sql$' | grep -v '\.env\.example$')
if [ -n "$bad" ]; then echo "Secret/runtime files are tracked:"; echo "$bad"; exit 1; fi
# crude content scan for pasted credentials
hits=$(git ls-files -z | xargs -0 grep -InE '(JWT_SECRET|INTERNAL_API_SECRET|NSE_GATEWAY_SECRET|api_secret|api_key)[A-Za-z_]*[ ]*[:=][ ]*["'"'"'][A-Za-z0-9+/=_-]{16,}["'"'"']' -- . ':!deploy/check_no_secrets.sh' 2>/dev/null | grep -v 'process.env\|os.getenv\|\.example' | head)
if [ -n "$hits" ]; then echo "Possible hard-coded credentials:"; echo "$hits"; exit 1; fi
echo "no secrets tracked"
