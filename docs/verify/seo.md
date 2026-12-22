# Search and crawler metadata

What search engines and answer engines read from glendy.ai.

## Sub-features

- Homepage `<title>`, `og:title` and `twitter:title` from `siteConfig.title` (`src/routes/index.tsx`). Other pages keep the root's `siteConfig.name`.
- `<link rel="canonical">` with absolute `https://glendy.ai` URLs on `/`, `/privacy` and `/terms`.
- Homepage JSON-LD (`src/lib/seo.ts`): Organization, WebSite and SoftwareApplication, built only from `siteConfig`, plus a FAQPage of the landing FAQ (`src/i18n/locales/en/landing.ts`). No offers, ratings or reviews.
- `noindex, nofollow` on `/login` (route head) and on the 404 page (`NotFound` in `src/router.tsx`, hoisted into `<head>` by React).
- `/robots.txt`, `/sitemap.xml` and `/llms.txt` are server routes. Production Cloudflare puts its managed content-signals comment block in front of the app's `robots.txt`.
- `src/server.ts` sends http requests for glendy.ai to https with a 301, keeping the path and query, and adds `strict-transport-security` to glendy.ai responses. Static assets from `public/` skip the Worker, so neither applies to them; the zone's Always Use HTTPS setting covers those.

## Driving it with verify:flow

`npm run verify:flow -- --features seo` checks the canonicals, parses the JSON-LD, checks noindex on `/login` and a 404, and fetches the three crawler files. Look for the `SEO:` `✓` lines.

The redirect needs a glendy.ai host, which Vite refuses. `src/server/https.test.ts` covers it. To see it by hand, start `vite dev` with `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=glendy.ai`, then:

```sh
curl -si -H 'Host: glendy.ai' 'http://localhost:3100/privacy?a=1'                            # 301, location https://glendy.ai/privacy?a=1
curl -si -H 'Host: glendy.ai' -H 'X-Forwarded-Proto: https' http://localhost:3100/privacy   # 200 with strict-transport-security
```
