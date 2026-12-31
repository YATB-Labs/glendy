# The billing funnel

PostHog events that show how many users start, complete or leave a Checkout, and what happens to the plan afterwards. The Worker sends all of them on the Glendy user ID, like the [onboarding funnel](onboarding-funnel.md), so the two join up. An ad blocker cannot drop them. `src/server/billing/analytics.ts` holds the types.

| Event | Sent when | Properties | Counted once by |
| - | - | - | - |
| `free_weekly_limit_reached` | An MCP call is refused because the 100 free calls are spent | `brand_id`, `limit` | User and UTC week |
| `checkout_started` | Stripe opened a Checkout session | plan, `checkout_id` | Sent as the session is created |
| `checkout_completed` | `checkout.session.completed` that is paid or needs no payment, or `checkout.session.async_payment_succeeded` | plan, `checkout_id`, `payment_status` | `checkout_id` |
| `checkout_canceled` | The user takes Checkout's cancel link (`reason: returned`), or `checkout.session.expired` arrives (`reason: expired`) | `brand_id`, `checkout_id`, `reason` | `checkout_id`, shared by both reasons |
| `billing_portal_opened` | Stripe opened a Customer Portal session | `brand_id` | Every opening counts |
| `subscription_upgraded`, `subscription_downgraded` | `customer.subscription.updated` changed the seats | plan, `previous_quantity` | Stripe event ID |
| `subscription_cancel_scheduled`, `subscription_resumed` | `customer.subscription.updated` set or cleared the cancellation | plan | Stripe event ID |
| `auto_reply_addon_added`, `auto_reply_addon_removed` | `customer.subscription.updated` added or removed the auto-reply add-on | plan | Stripe event ID |
| `subscription_payment_failed` | `invoice.payment_failed`, for each attempt | plan, `attempt` | Stripe event ID |
| `subscription_ended` | `customer.subscription.deleted` | plan, `reason` (Stripe's cancellation reason) | Subscription ID |

"plan" is `brand_id`, `plan`, `quantity` and `list_price_cents`. `quantity` is the paid seats, one for each member of the brand. `list_price_cents` is the monthly price of the seats before any promotion code. The auto-reply add-on is not in it.

- **Starts and completions can differ in `quantity`.** Both have the member count when Checkout opened. Someone who joins while it is open is added right after it completes, as a `subscription_upgraded`.
- **A canceled Checkout can still complete.** Stripe keeps the session open for 24 hours after the cancel link, so a user who goes back and pays sends both events.
- **An upgrade or downgrade is a team change.** Someone joined or left the brand. A quantity changed by hand in Stripe goes back to the member count, so it sends one of each.
- **`quantity` meant something else before the switch to seats.** It counted units of 100,000 calls, for the same price. A plan moved by `npm run billing:backfill-seats` sends one of these events when its member count is different.
- **A repeated delivery is not counted again.** The key is claimed in the D1 table `billing_analytics_event` before the event is sent.
- **Analytics never affects billing.** Events go out in `waitUntil`, with one try of two seconds, and errors are only logged. An event is lost if PostHog is down at that moment. Stripe stays the source of truth for revenue.
- **Self-hosted builds send none of these.** They need `BILLING_ENABLED="true"` and the PostHog variables.

MCP Analytics (`$mcp_tool_call`, [mcp-analytics.md](verify/mcp-analytics.md)) records every call, refused ones included, on the same user ID. `free_weekly_limit_reached` is the first refusal of the week as one funnel step. A funnel from use to payment is `$mcp_tool_call`, `free_weekly_limit_reached`, `checkout_started`, `checkout_completed`.

The saved charts are on the PostHog dashboard [Checkout and billing funnel](https://us.posthog.com/project/798425/dashboard/2546188).

Properties hold IDs, numbers and fixed values only. Do not add a name, an email, card data or a Stripe URL.
