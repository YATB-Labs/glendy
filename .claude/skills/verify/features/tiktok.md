---
paths:
  - 'src/server/social/**'
  - '!src/server/social/meta*'
  - 'src/server/sync/**'
  - 'src/routes/api/auth/tiktok*'
  - 'src/components/connect-card.tsx'
  - 'src/lib/connect.ts'
  - 'scripts/fake-tiktok.ts'
run:
  - npm run verify:flow -- --features tiktok
---

# TikTok connect, import and covers

TikTok connect through the fake OAuth server, then the background import.

Proof: The profile, every post with metrics, and each cover in local R2 after connect.

Details: [docs/verify/tiktok.md](../../../../docs/verify/tiktok.md)
