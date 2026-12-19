---
paths:
  - 'src/server/analytics/**'
  - 'src/routes/_app/posts.tsx'
  - 'src/routes/api/accounts/**'
  - 'src/routes/api/posts/**'
  - 'src/components/accounts-sheet.tsx'
  - 'src/components/post-card.tsx'
  - 'src/components/platform-badge.tsx'
  - 'src/components/app-nav.tsx'
  - 'src/components/sheet.tsx'
run:
  - npm run verify:flow -- --features analytics
---

# Analytics page

`/analytics`: each connected account with its newest posts and metrics, and managing connected accounts.

Proof: Accounts and posts render with covers from local R2. Disconnect revokes the token, the last TikTok can't be disconnected, and reconnect works, at desktop and phone widths.

Details: [docs/verify/analytics.md](../../../../docs/verify/analytics.md)
