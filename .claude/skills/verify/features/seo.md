---
paths:
  - 'src/lib/seo.ts'
  - 'src/routes/robots*.ts'
  - 'src/routes/sitemap*.ts'
  - 'src/routes/llms*.ts'
  - 'src/server/https.ts'
run:
  - npm run verify:flow -- --features seo
---

# Search and crawler metadata

Canonical links, the homepage JSON-LD, noindex on `/login` and the 404 page, `/robots.txt`, `/sitemap.xml`, `/llms.txt`, and the http to https redirect on glendy.ai.

Proof: Each public page names its canonical URL, the JSON-LD parses, and the crawler files answer 200 with their content types.

Details: [docs/verify/seo.md](../../../../docs/verify/seo.md)
