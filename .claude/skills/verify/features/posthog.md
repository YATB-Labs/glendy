---
paths:
  - 'src/server/posthog.ts'
  - 'src/lib/posthog.ts'
  - 'src/start.ts'
  - 'scripts/verify-posthog.ts'
run:
  - npm run verify:posthog
---

# PostHog

`npm run verify:posthog` (port 3150) points `VITE_PUBLIC_POSTHOG_*` at a local capture receiver and drives headless Chrome. It checks:

- a `$pageview` per route with no query or fragment in `$current_url`
- a browser `$exception`
- a Worker `$exception` (`source: server_function`) from a server function's bad input (`setInitialPassword`), with frames and without the input
- `$identify` with the new user's id on sign-up, and an anonymous id after Log out
- the onboarding funnel (`docs/onboarding-funnel.md`): `signup_code_sent`, one `signed_up`, `welcome_screen_viewed`, `welcome_finished`, `onboarding_step_completed` and `onboarding_completed`, on the user's id and without an email, name, brand name or free text
- nothing sent with both variables blank

Pass ends `PASS: 13 checks`. `social_account_connected` is covered by `src/server/social/connect.test.ts`.

## Gotchas

- posthog-js drops headless Chrome as a bot. The script sets a desktop user agent and launches Chrome with `--disable-blink-features=AutomationControlled`.
- posthog-js lazy-loads `exception-autocapture.js` from `<api_host>/static/`. The receiver serves it from `node_modules/posthog-js/dist`.
- posthog-node answers need `{"results":{}}`, or the SDK logs "unreadable response".
