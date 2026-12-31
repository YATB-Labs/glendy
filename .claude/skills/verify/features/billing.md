---
paths:
  - 'src/server/billing/**'
  - 'src/components/billing/**'
  - 'src/lib/billing.ts'
  - 'src/lib/image-models.ts'
  - 'src/server/library/generate-image*.ts'
  - 'src/lib/feature-flags.ts'
  - 'src/routes/_app/billing.tsx'
  - 'src/routes/billing_.upgrade.ts'
  - 'src/routes/_app.tsx'
  - 'src/routes/api/webhooks/stripe.ts'
  - 'src/server/mcp/tools.ts'
  - 'src/server/slack.ts'
  - 'src/server/email.ts'
  - 'src/server/mcp/functions.ts'
  - 'src/routes/_app/mcp.tsx'
  - 'scripts/verify-billing.ts'
  - 'src/server/team/members.ts'
  - 'src/server/team/invites.ts'
  - 'scripts/backfill-seats.ts'
  - 'scripts/verify-allowance-resets.ts'
  - 'scripts/verify-team.ts'
  - 'scripts/vite-fake-stripe.config.ts'
run:
  - npx vitest run src/server/billing src/lib/image-models.test.ts src/server/library/generate-image.test.ts src/server/slack.test.ts src/server/mcp/brand-of.test.ts src/server/mcp/protocol.test.ts src/server/db/schema.test.ts
  - npx vitest run scripts/backfill-seats.test.ts
  - npm run verify:allowance-resets
  - npm run verify:team
  - 'manual: npm run verify:billing: runs against the Glendy Stripe sandbox, so it needs the sandbox keys and a sandbox STRIPE_CALL_PLAN_PRICE_ID in .dev.vars and stripe listen'
  - 'manual: npm run verify:billing-wallet: same setup, on its own: the wallet top-up and generate_image, with a fake AI server'
  - 'manual: npm run verify:billing-wallet-real: spends about $0.15 of real AI Gateway credits: one image from each model, at the cost in the gateway log'
  - 'manual: npm run verify:billing-addon: same setup, plus a sandbox STRIPE_AUTO_REPLY_ADDON_PRICE_ID: the no-watermark add-on on the same subscription, the flag off and billing off'
  - 'manual: npm run verify:billing-promo: same setup, after verify:billing: a sandbox 100%-off code in the plan Checkout'
---

# Billing: external agent (MCP) calls

100 free MCP calls per UTC week per user, shared by their brands without a monthly plan (refused past 100 with a direct `/billing/upgrade` link and a one-time weekly nudge email), and the $20/month per person plan with unlimited MCP calls (every member of the brand has a paid seat: Stripe's quantity follows the member count; canceled or renewed in the Stripe Customer Portal), the $20/month add-on on that plan that takes the watermark off auto-replies, shown on `/billing` and `/mcp` when `BILLING_ENABLED=true`, the prepaid wallet that pays for images made with the MCP tool `generate_image`, plus the internal weekly usage monitor with Slack alerts and the billing events posted to a second Slack channel. Self-hosted builds meter nothing.

Proof: `verify:allowance-resets` runs the weekday cron on a local Worker with a fake Loops and a fake Stripe: each reset is told once, and a second run adds nothing. `verify:team` has a paid team on a fake Stripe that holds a quantity: joining, removal, Stripe down, and the cron that repairs it. The unit tests cover the free allowance (100 then refused, concurrency, week rollover), failed calls not counting (tool error or throw, the free slot held while a call runs), no limit with a plan, the seats that follow the team (joins at once, Stripe down, a quantity changed in the portal, plans sold per 100,000 calls left alone), the Stripe sync (only on the configured `STRIPE_CALL_PLAN_PRICE_ID`), test/live mode parity (a key of one mode refuses sessions, subscriptions and events of the other), and the exact Slack message of each billing event, posted once and never able to fail a webhook (`PRINT_SLACK=1 npx vitest run src/server/billing/slack-alerts.test.ts` prints them). By hand, `verify:billing` checks a call that fails inside the tool does not count, spends the 100 free calls over MCP, gets the 101st refused, rolls into a new week, then subscribes to the monthly plan, triggers the weekly Slack alerts, calls past 100,000, has a second person join and be removed (quantity 2, then 1), raises the quantity in the portal and sees it go back, renews the period, cancels and renews in the portal, ends the plan, restarts without the alerts channel secret to confirm nothing is sent, checks each step's billing funnel event on a local PostHog receiver (once each, none added by delivering every webhook again), and turns billing off to confirm calls past 100 are unmetered, against the Glendy Stripe sandbox, so it needs the sandbox keys, a sandbox `STRIPE_CALL_PLAN_PRICE_ID` ($20 USD monthly) and `stripe listen`. `verify:billing-promo` redeems a 100%-off code in the plan's Checkout with no card and checks the plan turns on.

Details: [docs/verify/billing.md](../../../../docs/verify/billing.md)

`verify:billing-addon` adds and removes the auto-reply add-on: D1 keeps the plan right with two items, the rule editor locks and unlocks, a declined card changes nothing, and nothing shows with the flag off.

The portal is where a plan is canceled and its card changed; the app sets the seats (`src/server/billing/seats.ts`) and the auto-reply add-on (`src/server/billing/subscription-changes.ts`). Its default configuration: quantity changes on in the sandbox only, which `verify:billing` needs, cancel at period end with a reason, payment method, invoice history, and customer name, email, address and tax ID.
