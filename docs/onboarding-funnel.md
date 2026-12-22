# The onboarding funnel

PostHog events that show how far a new user gets, from the sign-up form to a connected AI app. All of them use the Glendy user ID, except `signup_code_sent`, which is anonymous until the browser is identified after sign-up.

| Order | Event | Sent by | When | Properties |
| - | - | - | - | - |
| 1 | `signup_code_sent` | Browser | The sign-up form emailed a code. Google sign-ups skip it. | |
| 2 | `signed_up` | Worker | The account is created. | `method`: `email` or `google` |
| 3 | `welcome_screen_viewed` | Browser | A welcome story screen shows. Going back sends it again. | `screen` (its id in `WELCOME_SCREENS`), `screen_number` |
| 4 | `welcome_finished` | Browser | The user leaves the story. | `outcome`: `completed` or `skipped`, and the `screen` and `screen_number` they left from |
| 5 | `onboarding_step_completed` | Worker | About you is saved, each time. | `step`: `you`, `use_case`, `referral_source` |
| 6 | `onboarding_step_completed` | Worker | The first brand is created. | `step`: `brand` |
| 7 | `social_account_connected` | Worker | An account is connected for the first time, in onboarding or later. Optional. | `platform`, `during_onboarding` |
| 8 | `onboarding_completed` | Worker | Continue or Skip for now on the Connect step. | |
| 9 | `$mcp_initialize` | Worker | An AI app connects to `/api/mcp` ([MCP Analytics](verify/mcp-analytics.md)). | `$mcp_client_name` |

The Worker sends whatever the server saves, so an ad blocker cannot drop it. An ad blocker can drop the browser's events. Mark steps 3 and 4 as optional in a funnel that goes past them.

The saved funnels are on the PostHog dashboard [New user onboarding funnel](https://us.posthog.com/project/798425/dashboard/2545348). If you add, remove or rename a story screen, update its screen-by-screen funnel too.

Properties hold fixed values only. Do not add a name, an email, a brand name or free text. Worker events are typed in `src/server/posthog.ts`. What users do after that with the monthly plan is in [billing-funnel.md](billing-funnel.md).
