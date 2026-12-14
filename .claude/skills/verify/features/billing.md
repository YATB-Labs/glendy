---
paths:
  - 'src/server/billing/**'
  - 'src/lib/billing.ts'
  - 'src/routes/_app/billing.tsx'
  - 'src/routes/api/webhooks/stripe.ts'
  - 'scripts/fake-stripe.ts'
  - 'scripts/verify-billing.ts'
run:
  - npm run verify:billing
---

# Billing: prepaid carousels

With `BILLING_ENABLED=true`, each new carousel costs one prepaid carousel, and `/billing` (Billing in the sidebar, with a "12 left" badge) sells more on the lifetime ladder: carousels #1–10 at $5, #11–20 at $4, #21 on at $3. Retrying a failed draft, edits and new versions are free; deleting a carousel never gives one back. Design: Thomas's pick on the canvas `glendy carousel purchase` (direction A, B's tier lines, the Levels ladder), then refined in the app: the ladder folds behind See pricing, and the amount can be typed.

## Sub-features

- The ladder: `carouselLines` in `src/lib/billing.ts`, shared by the page and the server.
- The balance: paid `carousel_purchase` quantities minus `carousel_charge` rows. `chargeWrite` adds the charge to `newCarouselWrites`' batch, and the `carousel_charge_needs_balance` trigger (`drizzle/0057_carousel_billing.sql`) aborts the whole batch with `no_carousels_left` when none are left; `carousel_id_not_reused` stops a deleted carousel's request id from making a free one. `generateCarousel`, `duplicateCarousel` and `convertPost` return that code; the UI shows "You're out of carousels. Buy more, then try again." with a Buy carousels link (`StartError` in `src/components/carousel.tsx`).
- Buying: `startCarouselPurchase` saves an `open` purchase, then a Checkout Session (one line per tier, automatic tax, invoice, card saved for later) through `src/server/billing/stripe.ts`. The order is priced after paid and still-clearing purchases. Prices are looked up by `glendy_carousel_tier_{1,2,3}` and refused when they differ from the ladder or aren't tax-exclusive USD.
- The webhook `POST /api/webhooks/stripe` (`receiveStripeWebhook` in `src/server/billing/webhook-route.ts`): verifies `Stripe-Signature`, then `applyCheckoutEvent` moves the purchase whose id and Checkout session both match `open → paid | processing | expired`, `processing → paid | failed`, and saves the receipt link and card. Idempotent; a failed Stripe read answers 500 so Stripe delivers again.
- The page: three Levels behind a See pricing toggle, at rest with +1/+5/+10/+20 and Other, the buy row with a typed amount (0 goes back to rest) with tier lines and Buy N · $X, the return states (adding, added, bank confirming, bank failed), a canceled Checkout with the same amount picked again, the saved card and receipts.
- Billing off: no charge, no sidebar item, `/billing` is not found.

## How to verify

`npm run verify:billing`. It starts its own `vite dev` with `BILLING_ENABLED=true` on a fresh state (`scripts/verify-state.ts`) and the fake Stripe in process, signs up a new user, and drives the journey above in headless Chrome, checking D1 after each step. It then restarts the server with billing off and checks the sidebar and `/billing`. Needs `.dev.vars` with `STRIPE_API_ORIGIN=http://localhost:3105` and the fake keys from `.dev.vars.example`. Pass looks like `verify-billing passed: 26 checks`. `VERIFY_MEDIA=<dir>` keeps the screenshots and `billing.webm` there.

Not covered by the script: real Stripe, Stripe Tax and a real webhook delivery. To run those by hand, put the Glendy sandbox's `sk_test_` key and `STRIPE_API_ORIGIN=https://api.stripe.com` in `.dev.vars`, forward with `stripe listen --api-key <key> --forward-to localhost:<port>/api/webhooks/stripe` (its `whsec_` goes in `STRIPE_WEBHOOK_SECRET`), and buy with card 4242. Stripe Tax needs a head office set in the sandbox (Settings → Tax). A local user that bought through the fake keeps a `cus_fake_*` customer that real Stripe rejects: delete its `billing_customer` row. The unit tests (`src/server/billing/carousels.test.ts`) cover the signature check, redelivery and out-of-order events against a stubbed Stripe API.
