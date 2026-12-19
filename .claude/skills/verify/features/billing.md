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
  - npm run verify:billing
---

# Billing: brand-scoped prepaid external agent calls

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
- UI (`src/routes/_app/billing.tsx`, `src/routes/_app/mcp.tsx`, `src/routes/_app.tsx`):
  - `/billing` shows a brand `Picker` when a user owns 2+ brands, the selected brand's remaining external agent calls, preset packs ($5/5k, $10/10k, $25/25k) + Custom whole-dollar >= $5, Checkout return polling, saved card, and activity (starter grant, purchases with receipts, daily grouped call usage).
  - Sidebar shows `Billing` with a compact count badge for single-brand accounts and omits the badge for multi-brand accounts.

## How to verify

`npm run verify:billing`. Runs against the Glendy Stripe sandbox on a fresh local state with `BILLING_ENABLED=true` and `stripe listen` forwarding webhooks through a gate. Exercises signup + 1,000 starter calls, real JSON-RPC MCP calls (`list_brands` unmetered, `create_carousel` decrements), exhaustion + `out_of_calls` error pointing to `/billing`, canceled Checkout, paid $5 / 5,000 test Checkout with card 4242, second brand starting at 0 on `/billing` and `/mcp`, and `BILLING_ENABLED=false` (404 + unmetered MCP). Needs `.dev.vars` (`npm run env:pull`) and the `stripe` CLI. `VERIFY_MEDIA=<dir>` saves screenshots and `billing.webm`.
