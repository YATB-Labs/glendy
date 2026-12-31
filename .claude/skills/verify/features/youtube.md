---
paths:
  - 'src/server/social/**'
  - '!src/server/social/meta*'
  - '!src/server/social/tiktok*'
  - 'src/server/sync/**'
  - 'src/routes/api/auth/youtube*'
  - 'src/components/accounts-sheet.tsx'
  - 'src/components/connect-card.tsx'
  - 'src/routes/_app/accounts.tsx'
  - 'src/lib/connect.ts'
  - 'scripts/fake-youtube.ts'
  - 'src/server/publish/youtube.ts'
  - 'src/components/publish-youtube.tsx'
  - 'src/lib/youtube-publish.ts'
run:
  - npm run verify:flow -- --features youtube
---

# YouTube connect, import, analytics and Shorts

A YouTube channel connected through Google's consent screen, its videos and counts on `/accounts`, a Short posted from the composer, and its deletion on disconnect.

Proof: Every public video with a cover in local R2 and its views, likes, comments and shares on the Accounts page. The Short reaches the fake YouTube whole, with its title, visibility and cover. After a disconnect, access revoked at Google and no row or file of the channel left.

Details: [docs/verify/youtube.md](../../../../docs/verify/youtube.md)
