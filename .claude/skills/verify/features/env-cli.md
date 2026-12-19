---
paths:
  - 'scripts/env.ts'
  - 'scripts/env-drift.ts'
  - 'scripts/cloud-dev-vars.ts'
  - '.cursor/start.sh'
  - '.dev.vars.example'
  - 'scripts/verify-env-cli.ts'
run:
  - npm run verify:env-cli
  - 'manual: npm run -s env:check: reads the real Infisical dev and prod and the Worker, so it needs an Infisical login and a Wrangler login'
---

# Env sync with Infisical

`npm run env:*`: Infisical to `.dev.vars` and Worker secrets, by key name only.

Proof: `verify:env-cli` drives every command with stub CLIs and a canary value: no output contains a value, and `wrangler secret bulk` never runs.

Details: [docs/verify/env-cli.md](../../../../docs/verify/env-cli.md)
