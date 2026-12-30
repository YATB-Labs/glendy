# The onboarding funnel

PostHog events that show how far a new user gets, from the sign-up form to a connected AI app and the open app. All of them use the Glendy user ID, except `signup_code_sent`, which is anonymous until the browser is identified after sign-up.

| Order | Event | Sent by | When | Properties |
| - | - | - | - | - |
| 1 | `signup_code_sent` | Browser | The sign-up form emailed a code. Google sign-ups skip it. | |
| 2 | `signed_up` | Worker | The account is created. | `method`: `email` or `google` |
| 3 | `welcome_screen_viewed` | Browser | A welcome story screen shows. Going back sends it again. | `screen` (its id in `WELCOME_SCREENS`), `screen_number` |
| 4 | `welcome_finished` | Worker | The user finishes the story, once. While the story had a Skip button, the browser sent it. | `outcome`: `completed`. Older events also have `skipped`, and the `screen` and `screen_number` they left from |
| 5 | `onboarding_step_completed` | Worker | About you is saved, each time. | `step`: `you`, `use_case`, `referral_source` |
| 6 | `onboarding_step_completed` | Worker | The first brand is created. | `step`: `brand` |
| 7 | `social_account_connected` | Worker | An account is connected for the first time, in onboarding or later. Optional. | `platform`, `during_onboarding` |
| 8 | `onboarding_prompt_copied` | Browser | Copy prompt on the agent step (`/onboarding/agent`), each time. | `prompt`: `connect` |
| 9 | `mcp_client_authorized` | Worker | The user clicks Allow for an AI app, in onboarding or later. | `client_name` |
| 10 | `mcp_client_verified` | Worker | That app calls `verify_connection` for the first time, which lets the user go on. In onboarding or later. | `client_name`, `during_onboarding` |
| 11 | `onboarding_prompt_copied` | Browser | Copy prompt on the first-session page (`/onboarding/start`), each time. Optional. | `prompt`: `first_session` |
| 12 | `onboarding_completed` | Worker | Continue on the first-session prompt (`/onboarding/start`), after an agent has called `verify_connection`. | |

The Worker sends whatever the server saves, so an ad blocker cannot drop it. An ad blocker can drop the browser's events. Mark steps 3, 8 and 11 as optional in a funnel that goes past them. A view of any step is its `$pageview`, by path.

The saved funnels are on the PostHog dashboard [New user onboarding funnel](https://us.posthog.com/project/798425/dashboard/2545348). If you add, remove or rename a story screen, update its screen-by-screen funnel too.

Properties hold fixed values only. Do not add a name, an email, a brand name or free text. Worker events are typed in `src/server/posthog.ts`. What users do after that with the monthly plan is in [billing-funnel.md](billing-funnel.md).
