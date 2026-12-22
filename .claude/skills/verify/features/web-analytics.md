---
paths:
  - 'src/lib/cloudflare-web-analytics.ts'
  - 'scripts/verify-web-analytics.ts'
run:
  - npm run verify:web-analytics
---

# Cloudflare Web Analytics

`npm run verify:web-analytics` (port 3170) builds for production and opens `https://glendy.ai` in Chrome with every request answered by that build. It loads Cloudflare's real beacon, so it needs the internet, and answers the beacon's reports itself, so nothing reaches Cloudflare. It checks:

- one beacon tag, with the token and `spa`
- one view for the first page and one for the client-side route after it, with no query or fragment
- the same count when Cloudflare's injected copy is on the page too
- no tag on `/render/`, localhost or `dev.glendy.ai`
- no beacon in a build without the token

Pass ends `PASS: 10 checks`. It replaces `dist/` and deletes it at the end.

## Gotchas

- The beacon sends a page's load report (`eventType` 1) at once and its Web Vitals (`eventType` 3) when the visitor leaves the page. Count only the first as a view.
- Don't run it beside another verify script: they share `.dev.vars`.
