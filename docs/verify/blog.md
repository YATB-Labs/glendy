# Blog

The public blog at `/blog` (`src/routes/blog.index.tsx`) and `/blog/<slug>` (`src/routes/blog.$slug.tsx`), inside the shared header and footer of `src/routes/blog.tsx`. Posts are MDX files in `content/blog/<slug>.mdx`: YAML frontmatter, then Markdown that can import React components (`import { AspectRatios } from '#/components/blog/aspect-ratios'`, then `<AspectRatios />` on its own line). `Video` (`src/components/blog/video.tsx`) needs no import. `mdx.config.ts` compiles each post to a React component for Vite and Vitest, with GFM tables and the heading ids from `src/lib/blog-headings.ts`. `src/lib/blog.ts` reads the same files with `?raw` at build time, so the Worker never reads a file: it checks the frontmatter with zod and builds the table of contents from MDX's own parser and the same heading plugin, so its links match the rendered ids. The routes load metadata through the server functions in `src/server/blog.ts`. `blog.$slug.tsx`'s loader fetches the post's compiled module (`loadPostBody`, one chunk per post) before render, so the server sends the whole post, components included, and the browser hydrates it.

Images and videos live in their own R2 bucket, `glendy-blog-media` (binding `BLOG_MEDIA`), served publicly at `/blog-media/<key>` by `src/routes/blog-media.$.ts` with Range support (`src/server/r2-file.ts`, shared with the conversion asset route) and an immutable cache header: a new file gets a new key. Small static images can also go in `public/blog/`.

## Sub-features

- Index: the hero, topic pills and a search box that filter in the browser, the featured post (`featured: true`, else the newest), a two-column grid, a Get started free CTA to `/signup`, and an empty state with the mascot when no post is published.
- Post: breadcrumbs, the byline with published and updated dates and reading time, the TL;DR box (`tldr`), a sticky table of contents from 1024px, the MDX body with tables that scroll sideways on phones and any imported components, tags, the FAQ as `<details>` (`faq`), related posts (same category, then shared tags, then newest) and the CTA.
- Head: each page sets its own title, description, canonical, Open Graph and Twitter tags over the root's defaults (TanStack keeps the deepest route's tag per `name` or `property`). Posts add `og:type` article, `article:published_time`, `article:modified_time`, and JSON-LD for Article, BreadcrumbList and, with an FAQ, FAQPage.
- Drafts: posts in `content/blog/drafts/` are globbed only under `import.meta.env.DEV`, so they show in `vite dev` and a production build doesn't contain them: they are off the index and their URL is a 404. To publish one, move it up to `content/blog/`. `src/lib/blog.test.ts` covers the dev filter with `vi.stubEnv('DEV', false)`.

## Driving it

`npm run verify:blog` starts `vite dev` with local bindings on port 3153 (it refuses a port that already answers), puts a 3-second test clip in the run's local `glendy-blog-media` bucket, and checks the head of `/blog` and of every post it links, the 404 for an unknown slug, the draft sample on the index, `sitemap.xml` listing `/blog` and every published post, that the specs post's server HTML already has its imported graphic, and that `/blog-media` streams the clip (200, `video/mp4`, immutable), answers a Range request with 206 and 404s a missing key. In headless Chrome at 1280px and 390px it checks one h1 per page, no sideways scroll, the CTA's Get started free going to `/signup`, search with no matches and cleared, client-side navigation to a post, breadcrumbs, images, an FAQ question opening, the not-found page, clicking 3:4 in the specs post's graphic (proof it hydrated), and the draft's `<Video>` loading the clip's metadata from R2. Pass is exit 0 with only `✓` lines. `npm run verify:blog -- <dir>` also saves screenshots and a recording per width (needs `ffmpeg`). `BLOG_URL=<url>` drives a running server; add `BLOG_PROD=1` when it serves a production build, and the script expects the draft to be a 404 and skips the clip checks.

## Gotchas

- A frontmatter error fails the build and every page, and the error names the file. Quote YAML values that contain a colon followed by a space or that start with a backtick.
- MDX reads `<` and `{` in prose as JSX and expressions: write `&lt;` and `\{` in text, or put them in code. HTML comments are not allowed; use `{/* comment */}`.
- Posts are code, not sanitized content: anyone who can merge to the repo can run anything in a post. Review posts like code.
- The `glendy-blog-media` bucket must exist in the account before the first deploy with this binding.
- A post's `ogImage` is a path under `public/` at 1200×630, the size the root head declares.
