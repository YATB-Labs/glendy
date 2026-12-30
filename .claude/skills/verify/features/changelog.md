---
paths:
  - 'content/changelog/**'
  - 'src/i18n/urls.ts'
  - 'src/i18n/sizes.ts'
  - 'src/components/og-locales.tsx'
  - 'src/lib/seo.ts'
  - 'scripts/content-*.ts'
  - 'src/lib/changelog.ts'
  - 'src/server/changelog.ts'
  - 'src/server/changelog-functions.ts'
  - 'src/components/changelog.tsx'
  - 'src/routes/changelog.tsx'
  - 'src/routes/changelog_.rss*.ts'
  - 'src/routes/sitemap*.ts'
  - 'src/routes/site*.ts'
  - 'scripts/publish-changelog.ts'
  - 'scripts/verify-changelog.ts'
  - 'src/routes/changelog-draft-media.$.ts'
  - 'src/server/internal-admin.ts'
run:
  - npm run verify:changelog
---

# Changelog and What's new

The public changelog at `/changelog`, its RSS feed at `/changelog/rss.xml`, `/sitemap.xml`, and the What's new pill and drawer in the app sidebar. Entries are `changelog_entry` rows in D1, written by `npm run changelog:publish`.

Proof: `verify:changelog` checks the empty changelog, publishes fixture entries and an image with the real script, fetches the feed and sitemap, checks the signed-out page's head tags, filters by category, switches an entry's video tabs, loads an entry's image on the page, on a phone and in the drawer, checks an entry's links on the page, in Spanish and Arabic, in the drawer and in the feed, and checks the drawer's read state, on a desktop and a phone: an unread release opens it by itself once, and it stays closed after a reload, on another device, for a new sign-up and on public pages.

It then publishes the entry that `content/changelog/` translates and reads `/<lang>/changelog` in every language it has, and the Arabic app's drawer. With a later entry published beside it, only the launch entry shows its version, on the page and in the drawer, on a desktop and a phone.

Details: [docs/verify/changelog.md](../../../../docs/verify/changelog.md)
