---
paths:
  - 'src/server/billing/**'
  - 'src/lib/billing.ts'
  - 'src/routes/_app/billing.tsx'
  - 'src/routes/api/webhooks/stripe.ts'
  - 'scripts/verify-billing.ts'
run:
  - 'manual: npm run verify:billing: runs against the Glendy Stripe sandbox, so it needs the sandbox keys in .dev.vars and stripe listen'
---

# Billing: prepaid carousels

Prepaid carousels on `/billing` when `BILLING_ENABLED=true`.

Proof: By hand: `verify:billing` buys and spends carousels against the Glendy Stripe sandbox, so it needs the sandbox keys and `stripe listen`.

Details: [docs/verify/billing.md](../../../../docs/verify/billing.md)
