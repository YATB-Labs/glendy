---
paths:
  - 'src/server/posthog.ts'
  - 'src/lib/posthog.ts'
  - 'src/start.ts'
  - 'scripts/verify-posthog.ts'
run:
  - npm run verify:posthog
  - 'manual: onboarding_completed fires on the Connect step after a real account connects; check it in a live run'
---

# PostHog

`npm run verify:posthog` (port 3150) points `VITE_PUBLIC_POSTHOG_*` at a local capture receiver and drives headless Chrome. It checks:

- a `$pageview` per route with no query or fragment in `$current_url`
- a browser `$exception`
- a Worker `$exception` (`source: server_function`) from bad waitlist input, with frames and without the input
- `waitlist_form_succeeded`
- `$identify` with the new user's id on sign-up, and an anonymous id after Log out
- nothing sent with both variables blank

Pass ends `PASS: 8 checks`.

## Gotchas

- posthog-js drops headless Chrome as a bot. The script sets a desktop user agent and launches Chrome with `--disable-blink-features=AutomationControlled`.
- posthog-js lazy-loads `exception-autocapture.js` from `<api_host>/static/`. The receiver serves it from `node_modules/posthog-js/dist`.
- posthog-node answers need `{"results":{}}`, or the SDK logs "unreadable response".
