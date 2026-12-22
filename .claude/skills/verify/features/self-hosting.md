---
paths:
  - 'scripts/deploy-config.ts'
  - 'scripts/deploy-config.test.ts'
  - 'scripts/optional-secrets.ts'
  - 'src/optional-secrets.d.ts'
  - '.env.example'
  - 'SELF_HOSTING.md'
run:
  - npx vitest run scripts/deploy-config.test.ts
  - 'manual: a deploy build with a filled-in .env.production.local, because it writes dist/ and needs the values of one deployment'
---

# Self-hosting: one deployment's values

An account, database, domain, company and Meta configurations come from the environment, never from `wrangler.jsonc`. A deploy that lacks one fails.

Proof: the test applies a deployment's values to the real `wrangler.jsonc`, checks what comes out, and checks that a deploy without them throws.

By hand, with nothing deployed: copy `.env.example` to `.env.production.local` with made-up values, run `GLENDY_DEPLOY=1 npm run build`, and read `account_id`, `routes`, `d1_databases` and `vars` in `dist/server/wrangler.json`. `WORKERS_CI=1 npx vite build` without the file must fail and name every value. Then `npx wrangler deploy --dry-run`. Delete `.env.production.local` after.
