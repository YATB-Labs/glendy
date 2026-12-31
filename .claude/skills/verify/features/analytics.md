---
paths:
  - 'src/server/analytics/**'
  - 'src/server/sync/refresh.ts'
  - 'src/server/sync/functions.ts'
  - 'src/routes/_app/accounts.tsx'
  - 'src/routes/_app/posts.tsx'
  - 'src/routes/api/accounts/**'
  - 'src/routes/api/posts/**'
  - 'src/components/accounts-sheet.tsx'
  - 'src/components/post-card.tsx'
  - 'src/components/from-this-video.tsx'
  - 'src/components/platform-badge.tsx'
  - 'src/components/sheet.tsx'
run:
  - npm run verify:flow -- --features analytics
---

# Analytics page

`/accounts`: each connected account with its newest posts and metrics, and managing connected accounts.

Proof: Accounts and posts render with covers from local R2. Refresh posts brings back a post missing since the last sync without a reload, a second click within 5 minutes starts nothing, a refresh updates the views, likes and comments of a post already stored, and the 3x/day cron re-syncs every account. Disconnect revokes the token, the last TikTok can't be disconnected, and reconnect works, at desktop and phone widths.

Details: [docs/verify/analytics.md](../../../../docs/verify/analytics.md)
