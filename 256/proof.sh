#!/bin/bash
# LABEL=after bash proof.sh : agent off, then on (they share .dev.vars); each films and measures all widths at once.
D=$(dirname "$0"); [ -e .dev.vars ] && { echo ".dev.vars exists"; exit 1; }
trap 'rm -f .dev.vars' EXIT
sed -e "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -base64 32)|" -e "s|^TOKEN_ENCRYPTION_KEY=.*|TOKEN_ENCRYPTION_KEY=$(openssl rand -base64 32)|" -e "s|^BETTER_AUTH_URL=.*|BETTER_AUTH_URL=http://localhost:3177|" -e "/^GLENDY_AGENT_ENABLED=/d" .dev.vars.example > .dev.vars
r=0; for a in ${AGENTS:-false true}; do echo "== agent $a"; AGENT=$a node "$D/proof.ts" 2>&1 | grep -v Warning; [ ${PIPESTATUS[0]} = 0 ] || r=1; done; exit $r
