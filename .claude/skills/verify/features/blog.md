---
paths:
  - 'content/blog/**'
  - 'src/lib/blog.ts'
  - 'src/lib/blog-format.ts'
  - 'src/server/blog.ts'
  - 'src/components/blog-ui.tsx'
  - 'src/routes/blog*.tsx'
  - 'scripts/verify-blog.ts'
run:
  - npm run verify:blog
---

# Blog

The public blog at `/blog` and `/blog/<slug>`, built from the Markdown files in `content/blog/`.

Proof: `verify:blog` reads each page's server-rendered head (one canonical, article Open Graph tags, JSON-LD that parses: CollectionPage, Article, BreadcrumbList, FAQPage), drives search and client-side navigation in Chrome at 1280px and 390px, and checks that an unknown slug is a 404 and that the draft sample shows in dev only.

Details: [docs/verify/blog.md](../../../../docs/verify/blog.md)
