---
paths:
  - 'content/changelog/**'
  - 'src/lib/changelog.ts'
  - 'src/components/changelog.tsx'
  - 'src/routes/changelog.tsx'
  - 'src/routes/changelog_.rss*.ts'
  - 'src/routes/sitemap*.ts'
  - 'scripts/verify-changelog.ts'
run:
  - npm run verify:changelog
---

# Changelog and What's new

The public changelog at `/changelog`, its RSS feed at `/changelog/rss.xml`, `/sitemap.xml`, and the What's new pill and drawer in the app sidebar. Entries are `content/changelog/<date>-<slug>.md`.

Proof: `verify:changelog` fetches the feed and sitemap, checks the signed-out page's head tags, filters by category, switches a fixture entry's video tabs, then signs up a user and opens the drawer: the Unread dot shows, opening clears it, and it stays cleared after a reload.

Details: [docs/verify/changelog.md](../../../../docs/verify/changelog.md)
