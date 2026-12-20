# Blog

The public blog at `/blog` (`src/routes/blog.index.tsx`) and `/blog/<slug>` (`src/routes/blog.$slug.tsx`), inside the shared header and footer of `src/routes/blog.tsx`. Posts are Markdown files with YAML frontmatter in `content/blog/<slug>.md`. `src/lib/blog.ts` bundles them at build time with `import.meta.glob(..., { query: '?raw', eager: true })`, so the Worker never reads a file. It checks the frontmatter with zod, renders the body with `marked` (raw HTML escaped, only http, https, mailto and relative URLs kept, `#` demoted to h2), and builds the table of contents from the h2 and h3 ids. The routes load through the server functions in `src/server/blog.ts`, so the posts and the parsers stay out of the client bundle.

## Sub-features

- Index: the hero, topic pills and a search box that filter in the browser, the featured post (`featured: true`, else the newest), a two-column grid, a CTA to the landing page's waitlist, and an empty state with the mascot when no post is published.
- Post: breadcrumbs, the byline with published and updated dates and reading time, the TL;DR box (`tldr`), a sticky table of contents from 1024px, the body with tables that scroll sideways on phones, tags, the FAQ as `<details>` (`faq`), related posts (same category, then shared tags, then newest) and the CTA.
- Head: each page sets its own title, description, canonical, Open Graph and Twitter tags over the root's defaults (TanStack keeps the deepest route's tag per `name` or `property`). Posts add `og:type` article, `article:published_time`, `article:modified_time`, and JSON-LD for Article, BreadcrumbList and, with an FAQ, FAQPage.
- Drafts: `draft: true` posts show in `vite dev` only (`import.meta.env.DEV`). In a production build they are left off the index and their URL is a 404. `src/lib/blog.test.ts` covers this with `vi.stubEnv('DEV', false)`.

## Driving it

`npm run verify:blog` starts `vite dev` with local bindings on port 3153 and checks the head of `/blog` and of every post it links, the 404 for an unknown slug, and the draft sample on the index. In headless Chrome at 1280px and 390px it checks one h1 per page, no sideways scroll, search with no matches and cleared, client-side navigation to a post, breadcrumbs, images, an FAQ question opening, and the not-found page. Pass is exit 0 with only `✓` lines. `npm run verify:blog -- <dir>` also saves screenshots and a recording per width (needs `ffmpeg`). `BLOG_URL=<url>` drives a running server; add `BLOG_PROD=1` when it serves a production build, and the script expects the draft to be a 404.

## Gotchas

- A frontmatter error fails the build and every page, and the error names the file. Quote YAML values that contain a colon followed by a space or that start with a backtick.
- A post's `ogImage` is a path under `public/` at 1200×630, the size the root head declares.
