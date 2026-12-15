#!/usr/bin/env bash
# Per-boot: Docker engine (no systemd in Cloud Agent VMs), Infisical *dev* into .dev.vars, then scripts/run-glendy.
# Idempotent: skip if Glendy is already listening on 3000.
set -euo pipefail
[ ! -d '/agent/repos/glendy' ] || cd '/agent/repos/glendy' || exit $?

if lsof -nP -iTCP:3000 -sTCP:LISTEN >/dev/null 2>&1; then
  exit 0
fi

if ! docker info >/dev/null 2>&1; then
  if ! pgrep -x dockerd >/dev/null 2>&1; then
    sudo -n dockerd >/tmp/glendy-dockerd.log 2>&1 &
  fi
  for _ in $(seq 1 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
  if ! docker info >/dev/null 2>&1 && [ -S /var/run/docker.sock ]; then
    sudo -n chmod 666 /var/run/docker.sock || true
  fi
fi

node scripts/cloud-dev-vars.ts
unset INFISICAL_GLENDY_DEV_TOKEN
export GLENDY_CLOUD_REAL_ENV=1
if [ -n "${CLOUDFLARE_API_TOKEN:-}" ]; then
  unset GLENDY_LOCAL_BINDINGS || true
  echo "==> CLOUDFLARE_API_TOKEN is set: Vite remote bindings on (Workers AI / Vectorize). Not deploying."
else
  export GLENDY_LOCAL_BINDINGS=1
  echo "==> CLOUDFLARE_API_TOKEN is unset: Vite local bindings only (Workers AI / Vectorize off)"
fi
exec npm run run-glendy
