---
paths:
  - 'scripts/cloudflare-migration.ts'
  - 'scripts/cloudflare-r2-sync.ts'
  - 'scripts/wrangler-config.ts'
  - 'scripts/delta-d1.py'
  - 'scripts/order-d1-export.py'
  - '.claude/skills/verify/scripts/cloudflare-migration-fixture.sh'
run:
  - bash .claude/skills/verify/scripts/cloudflare-migration-fixture.sh
---

# Cloudflare migration CLI

The Cloudflare migration CLI (`scripts/cloudflare-migration.ts`) on local fixtures.

Proof: The fixture script migrates seeded local data, checks the read-back and foreign keys, and confirms a second comparison emits no patch. Remote writes need explicit approval.

Details: [docs/verify/cloudflare-migration.md](../../../../docs/verify/cloudflare-migration.md)
