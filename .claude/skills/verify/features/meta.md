---
paths:
  - 'src/server/social/**'
  - '!src/server/social/tiktok*'
  - 'src/server/sync/**'
  - 'src/routes/api/auth/instagram*'
  - 'src/routes/api/auth/facebook*'
  - 'src/components/connect-card.tsx'
  - 'src/lib/connect.ts'
  - 'scripts/fake-meta.ts'
run:
  - npm run verify:flow -- --features meta
---

# Instagram and Facebook Page connect (Meta)

Instagram and Facebook Page connect through Meta's Unified Login.

Proof: On the fake Meta: cancel, nothing shared, two accounts in one login, and the 17-digit Instagram id kept intact, each followed by the import.

Details: [docs/verify/meta.md](../../../../docs/verify/meta.md)
