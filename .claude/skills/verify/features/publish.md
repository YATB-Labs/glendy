---
paths:
  - 'src/server/publish/**'
  - 'src/server/social/tiktok.ts'
  - 'scripts/fake-tiktok.ts'
  - 'scripts/verify-share-post.ts'
  - 'src/server/signing.ts'
  - 'src/routes/_app/publish.tsx'
  - 'src/components/composer/**'
  - 'scripts/verify-composer.ts'
  - 'src/routes/api/media/**'
  - 'src/components/publish*.tsx'
  - 'src/lib/publish.ts'
  - 'src/lib/tiktok-publish.ts'
  - 'src/lib/meta-publish.ts'
  - 'src/lib/youtube-publish.ts'
  - 'src/lib/publish-rules.ts'
  - 'src/routes/api/publish-posts/**'
  - 'src/routes/api/brands/$brandId.publish-posts.ts'
run:
  - npm run verify:flow -- --features publish
---

# Publishing

The composer: photos and videos to TikTok, Instagram and Facebook Pages, now or scheduled. A YouTube Short goes through the same path, and the youtube feature drives it.

Proof: Each job reaches the fake platform with its settings and signed media. A post marked due publishes once on the cron sweep.

Details: [docs/verify/publish.md](../../../../docs/verify/publish.md)
