---
paths:
  - 'src/server/billing/**'
  - 'src/components/billing/**'
  - 'src/lib/billing.ts'
  - 'src/lib/feature-flags.ts'
  - 'src/routes/_app/billing.tsx'
  - 'src/routes/_app.tsx'
  - 'src/routes/api/webhooks/stripe.ts'
  - 'scripts/verify-billing.ts'
run:
  - npx vitest run src/server/billing src/server/mcp/brand-of.test.ts src/server/mcp/protocol.test.ts
  - 'manual: npm run verify:billing: runs against the Glendy Stripe sandbox, so it needs the sandbox keys in .dev.vars and stripe listen'
---

# Billing: brand-scoped prepaid external agent calls

Prepaid external agent calls per brand on `/billing` when `BILLING_ENABLED=true`, with a 1,000-call starter grant on a user's first brand.

Proof: The unit tests cover the ledger, metering and Checkout settling. By hand, `verify:billing` spends starter calls over MCP, runs out, and buys a pack against the Glendy Stripe sandbox, so it needs the sandbox keys and `stripe listen`.

Details: [docs/verify/billing.md](../../../../docs/verify/billing.md)
