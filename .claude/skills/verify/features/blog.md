---
paths:
  - 'content/blog/**'
  - 'src/lib/blog.ts'
  - 'src/lib/blog-format.ts'
  - 'src/server/blog.ts'
  - 'src/lib/blog-headings.ts'
  - 'src/components/blog-ui.tsx'
  - 'src/components/blog/**'
  - 'src/routes/blog*.tsx'
  - 'src/routes/blog-media.$.ts'
  - 'src/server/r2-file.ts'
  - 'mdx.config.ts'
  - 'src/routes/sitemap*.ts'
  - 'scripts/verify-blog.ts'
run:
  - npm run verify:blog
---

# Blog

The public blog at `/blog` and `/blog/<slug>`, built from the MDX files in `content/blog/`, with images and videos from the `BLOG_MEDIA` R2 bucket at `/blog-media/<key>`.

Proof: `verify:blog` reads each page's server-rendered head (one canonical, article Open Graph tags, JSON-LD that parses: CollectionPage, Article, BreadcrumbList, FAQPage), drives search, client-side navigation, the specs post's imported graphic and the draft's R2 video in Chrome at 1280px and 390px, checks Range requests on `/blog-media`, and checks that an unknown slug is a 404, that the draft sample (in `content/blog/drafts/`) shows in dev only, and that `sitemap.xml` lists `/blog` and every published post.

Details: [docs/verify/blog.md](../../../../docs/verify/blog.md)
