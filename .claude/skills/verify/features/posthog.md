---
paths:
  - 'src/server/posthog.ts'
  - 'src/lib/posthog.ts'
  - 'src/start.ts'
  - 'src/server.ts'
  - 'src/server/auth.ts'
  - 'src/server/cron.ts'
  - 'src/server/workflows.ts'
  - 'src/server/expected-error.ts'
  - 'src/server/validator-error.ts'
  - 'vite.config.ts'
  - 'scripts/posthog-receiver.ts'
  - 'scripts/verify-posthog.ts'
  - 'scripts/verify-source-maps.ts'
run:
  - npm run verify:posthog
  - npm run verify:source-maps
---

# PostHog

`npm run verify:posthog` (port 3150) points `VITE_PUBLIC_POSTHOG_*` at a local capture receiver and drives headless Chrome. It checks:

- a `$pageview` per route with no query or fragment in `$current_url`, and with its UTM tags and referring domain
- `$web_vitals` (FCP first, the rest as the page unloads) and `$pageleave`
- no query or fragment in any event
- a browser `$exception`
- `$identify` with the new user's id on sign-up, and an anonymous id after Log out
- the onboarding funnel (`docs/onboarding-funnel.md`): `signup_code_sent`, one `signed_up`, `welcome_screen_viewed`, `welcome_finished`, `onboarding_step_completed` and `onboarding_completed`, on the user's id and without an email, name, brand name or free text
- one `$exception`, with stack frames and no message, for each real Worker crash: a server function, an API route (`worker`), Better Auth, a cron job, an MCP tool, and a Workflow step that ran out of retries. The script makes each crash by renaming a table away in the local database, and the Workflow one by running no AI server
- no `$exception` for bad input to a server function, a refused MCP call (`not_found`, `invalid_input`), or a Workflow stopped while its step waits to retry
- no email, token, SQL or database message in any Worker `$exception`
- nothing sent with both variables blank

Pass ends `PASS: 30 checks`. The Workflow's retries take about 70 seconds. `social_account_connected` is covered by `src/server/social/connect.test.ts`.

`npm run verify:source-maps` (port 3160) builds with the source map upload pointed at a local stand-in for PostHog. It checks that every chunk with source has a chunk id and an uploaded map, and that `dist/client` has no map. Then it runs that build, crashes the Worker and the browser, and maps the reported frames back to the original files with the uploaded maps. Pass ends `PASS: 5 checks`. It replaces `dist/` and deletes it at the end.

Not covered by a live run: a crash inside the `CarouselLive` Durable Object, and the upload to the real PostHog API.

## Gotchas

- Better Auth also answers its own crashes. `logAuth` in `src/server/auth.ts` reports the errors it logs.
- TanStack Start answers a crash in an API route with a 500 itself, so the `catch` in `src/server.ts` never sees it. The request middleware in `src/start.ts` reports it.
- Leave no page open while a table is renamed away. An open `/mcp` page refetches and adds its own `server_function` crash.
- posthog-js drops headless Chrome as a bot. The script launches Chrome with `--user-agent` and `--disable-blink-features=AutomationControlled`. A user agent set on the Playwright context is gone while a page unloads, so posthog-js drops `$pageleave`.
- posthog-js lazy-loads `exception-autocapture.js` and `web-vitals.js` from `<api_host>/static/<version>/`. The receiver serves it from `node_modules/posthog-js/dist`.
- posthog-js gzips only when the remote config lists it. Without gzip it sends JSON, and the browser drops that request's CORS preflight as the page unloads.
- posthog-node answers need `{"results":{}}`, or the SDK logs "unreadable response".
