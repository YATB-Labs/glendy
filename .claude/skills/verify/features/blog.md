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
  - 'src/i18n/urls.ts'
  - 'src/i18n/sizes.ts'
  - 'src/components/og-locales.tsx'
  - 'src/lib/seo.ts'
  - 'scripts/content-*.ts'
  - 'scripts/verify-blog.ts'
run:
  - npm run verify:blog
---

# Blog

The public blog at `/blog` and `/blog/<slug>`, built from the MDX files in `content/blog/`, with images and videos from the `BLOG_MEDIA` R2 bucket at `/blog-media/<key>`.

Proof: `verify:blog` reads each page's server-rendered head (one canonical, article Open Graph tags, JSON-LD that parses: CollectionPage, Article, BreadcrumbList, FAQPage), drives search, client-side navigation, the specs post's imported graphic and the draft's R2 video in Chrome at 1280px and 390px, checks Range requests on `/blog-media`, and checks that an unknown slug is a 404, that the draft sample (in `content/blog/drafts/`) shows in dev only, and that `sitemap.xml` lists `/blog` and every published post.

It also reads every post in every language it is translated into (language from the URL, hreflang, canonical, sitemap), checks mirroring in Spanish and Arabic, and reads the untranslated draft falling back to English with `noindex`.

Details: [docs/verify/blog.md](../../../../docs/verify/blog.md)
