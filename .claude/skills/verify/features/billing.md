---
paths:
  - 'src/server/billing/**'
  - 'src/components/billing/**'
  - 'src/lib/billing.ts'
  - 'src/lib/feature-flags.ts'
  - 'src/routes/_app/billing.tsx'
  - 'src/routes/_app.tsx'
  - 'src/routes/api/webhooks/stripe.ts'
  - 'src/server/mcp/tools.ts'
  - 'src/server/slack.ts'
  - 'src/server/email.ts'
  - 'scripts/verify-billing.ts'
run:
  - npx vitest run src/server/billing src/server/slack.test.ts src/server/mcp/brand-of.test.ts src/server/mcp/protocol.test.ts src/server/db/schema.test.ts
  - 'manual: npm run verify:billing: runs against the Glendy Stripe sandbox, so it needs the sandbox keys in .dev.vars and stripe listen'
---

# Billing: brand-scoped external agent calls

Pay-as-you-go external agent calls per brand on `/billing` when `BILLING_ENABLED=true`, with a 1,000-call starter grant on a user's first brand, the $20/month per 1M calls plan per brand (any number of units, blocked at the limit until more are added), and the internal weekly usage monitor with Slack alerts.

Proof: The unit tests cover the ledger, metering and Checkout settling. By hand, `verify:billing` spends starter calls over MCP, runs out, buys a pack, then subscribes to the monthly plan, triggers the weekly Slack alerts, hits the 1M limit (blocked, emailed, banner), adds a unit, renews, cancels and resumes, ends the plan, and restarts without the alerts channel secret to confirm nothing is sent, against the Glendy Stripe sandbox, so it needs the sandbox keys and `stripe listen`.

Details: [docs/verify/billing.md](../../../../docs/verify/billing.md)
