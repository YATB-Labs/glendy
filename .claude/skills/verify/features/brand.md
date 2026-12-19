---
paths:
  - 'public/*'
  - 'src/lib/site.ts'
  - 'src/lib/mascot.ts'
  - 'src/components/glendy-mark.tsx'
  - 'src/components/legal.tsx'
  - 'src/routes/privacy.tsx'
  - 'src/routes/terms.tsx'
  - 'scripts/brand-assets.ts'
  - 'scripts/verify-mascot.ts'
run:
  - npm run verify:flow -- --features brand
  - npm run verify:mascot
---

# Brand assets and social tags

The mascot as favicon, touch icons, social card and in-app logo, plus its moods.

Proof: Head tags and static assets answer 200 with the right types, and `verify:mascot` renders every mood on `/dev/mascot`.

Details: [docs/verify/brand.md](../../../../docs/verify/brand.md)
