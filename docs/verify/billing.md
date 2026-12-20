# Billing: brand-scoped external agent calls (pay-as-you-go and Unlimited)

With `BILLING_ENABLED=true` (and default-off `AI_WALLET_ENABLED` and `BYOM_ENABLED`), external agent calls are prepaid per brand at $1 per 1,000 calls ($5 minimum = 5,000 calls, never expire). Each user receives 1,000 one-time free external agent calls on the first brand they create. Legacy Dec 16 AI-token wallet and BYOM subscription code remains intact behind `AI_WALLET_ENABLED` and `BYOM_ENABLED`.

## Sub-features

- Feature flags (`src/server/billing/flags.ts`): `billingEnabled()`, `aiWalletEnabled()`, `byomEnabled()`, `agentCallsEnabled()`. Self-hosted builds leave `BILLING_ENABLED="false"`: no metering, no gating, no Billing nav link, `/billing` returns 404.
- Brand-scoped balance and ledger (`drizzle/0067_agent_calls.sql`, `src/server/billing/agent-calls.ts`):
  - `user.starter_grant_claimed_at` and `user.starter_grant_brand_id` record the one-time 1,000-call starter grant per user without a foreign key, so deleting/recreating brands never mints another grant and additional brands start at 0.
  - `agent_call_balance` holds the materialized non-negative balance per brand, mutated strictly by `agent_call_ledger` triggers (`agent_call_ledger_no_update`, `agent_call_ledger_no_delete`, `agent_call_ledger_sign`, `agent_call_ledger_guard`, `agent_call_ledger_apply`).
  - `consumeBrandAgentCall` atomically decrements by 1 or returns `out_of_calls`.
- Stripe test-mode pack purchases (`src/server/billing/agent-calls-checkout.ts`, `src/server/billing/webhook-route.ts`):
  - `startAgentCallPurchase` validates brand ownership and whole-dollar amount >= $5, persists an `open` `agent_call_purchase`, and creates a test-mode Checkout Session (`metadata.kind = 'agent_call_purchase'`). Live Stripe keys and live webhook events are refused.
  - `applyAgentCallCheckoutEvent` settles `open -> processing | paid | failed | expired` and credits `agent_call_ledger` idempotently via `purchase:<id>`, enriching receipt URL and saved card.
- Unlimited, $20/month per brand (`drizzle/0070_unlimited_agent_calls.sql`, `src/server/billing/unlimited.ts`):
  - `agent_call_subscription` keeps one row per Stripe subscription (history per brand). Checkout (`metadata.kind = 'agent_call_unlimited'`, inline recurring `price_data`) refuses a brand that already has an entitled or past-due plan. Owner only, through `requireBrand`.
  - `executeMcpTool` asks `hasUnlimitedAgentCalls` first: `active` or `trialing`, and within `current_period_end` plus a 48-hour renewal grace, admits the call without a ledger debit, so the prepaid balance waits for when the plan ends.
  - `applyUnlimitedStripeEvent` handles `checkout.session.completed`, `customer.subscription.*`, `invoice.paid` and `invoice.payment_failed` by re-reading the Subscription from Stripe; the upsert only overwrites an older `stripe_synced_at`. It ignores BYOM, call pack and wallet events.
  - Cancel at period end and resume (`setUnlimitedCancelAtPeriodEnd`), and the Stripe Customer Portal (`openUnlimitedPortal`).
- Weekly usage monitor (`src/server/billing/weekly-usage.ts`): every admitted metered MCP call on either plan adds 1 to `agent_call_weekly_usage` (brand, Monday 00:00 UTC in ms) inside `waitUntil`. Reaching a multiple of 100,000, or passing 1,000,000, claims a row in `agent_call_weekly_alert` (primary key brand, week, threshold; `exceeded_1m` uses threshold 1,000,001) and posts it with the internal Slack bot (`src/server/slack.ts`, `chat.postMessage` to `SLACK_ALERTS_CHANNEL_ID` with `SLACK_BOT_TOKEN`, both optional secrets). Either one blank sends nothing; a failed post (HTTP error or Slack's `ok: false`) leaves `sent_at` null and never affects the MCP response.
- UI (`src/routes/_app/billing.tsx`, `src/components/billing/unlimited-card.tsx`, `src/routes/_app/mcp.tsx`, `src/routes/_app.tsx`):
  - `/billing` shows a brand `Picker` when a user owns 2+ brands, the selected brand's remaining external agent calls, preset packs ($5/5k, $10/10k, $25/25k) + Custom whole-dollar >= $5, Checkout return polling, saved card, and activity (starter grant, purchases with receipts, daily grouped call usage).
  - Sidebar shows `Billing` with a compact count badge for single-brand accounts and omits the badge for multi-brand accounts.

## How to verify

`npm run verify:billing`. Runs against the Glendy Stripe sandbox on a fresh local state with `BILLING_ENABLED=true` and `stripe listen` forwarding webhooks through a gate. Exercises signup + 1,000 starter calls, real JSON-RPC MCP calls (`list_brands` unmetered, `create_carousel` decrements), exhaustion + `out_of_calls` error pointing to `/billing`, canceled Checkout, paid $5 / 5,000 test Checkout with card 4242, second brand starting at 0 on `/billing` and `/mcp`, the Unlimited journey (subscribe with card 4242, MCP calls without a debit, weekly counts, the 100k and >1M Slack alerts once each on a local mock of Slack's `chat.postMessage` (bearer token, channel), cancel at period end and resume, the Stripe portal, cancel in Stripe and the prepaid balance spent again), a restart without `SLACK_ALERTS_CHANNEL_ID` (the call is counted, nothing is posted or claimed), and `BILLING_ENABLED=false` (404, unmetered MCP, no weekly count). Needs `.dev.vars` (`npm run env:pull`) and the `stripe` CLI. `VERIFY_MEDIA=<dir>` saves screenshots and `billing.webm`.
