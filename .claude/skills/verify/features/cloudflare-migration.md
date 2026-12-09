---
paths:
  - 'scripts/cloudflare-migration.ts'
  - 'scripts/cloudflare-r2-sync.ts'
  - 'scripts/wrangler-config.ts'
  - 'scripts/delta-d1.py'
  - 'scripts/order-d1-export.py'
  - '.claude/skills/verify/scripts/cloudflare-migration-fixture.sh'
run:
  - .claude/skills/verify/scripts/cloudflare-migration-fixture.sh
---

# Cloudflare migration CLI

Use a fresh checkout with no local glendy database. Run `npm ci` first.

## Rehearse a D1 delta locally

Run the fixture through Wrangler’s local D1. The script creates an isolated database, moves a child row to a new parent, and applies an insert, update, and delete on the waitlist. It checks the read-back, verifies foreign keys, and confirms the second comparison emits no patch.

```sh
bash .claude/skills/verify/scripts/cloudflare-migration-fixture.sh
```

`npm run cf:migrate -- d1-import "$SNAPSHOT" --local` takes its target from the generated YATB config and requires an empty local D1. Check the fixture rows and migration ledger, then repeat the import and expect rejection. The migration runbook has the config command.

## Verify the remote staging rehearsal

`npm run cf:migrate -- dry-run` and `npm run cf:migrate -- verify` only read remote state. During an approved YATB staging rehearsal, run `apply` between them. Save counts and checksums only. Check all D1 tables match and that the R2 manifests match, including all starter-style images. Verify the existing YATB `glendy` D1 remains separate. Use `d1-sync --verify` or `r2-copy --verify` to isolate failures.

Build with the generated staging config. Check the emitted config pins the YATB account and new D1 and disables routes, workers.dev, and preview URLs. After an approved staging deployment, read the Worker's settings, workflows, Durable Object and container inventory, and compare Worker secret names to `secrets.required`. Keep `glendy.ai` on its source Worker throughout the rehearsal.
