---
paths:
  - 'src/server/posthog.ts'
  - 'src/lib/posthog.ts'
run:
  - manual: this file
---

# Verify PostHog

Set `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN` and `VITE_PUBLIC_POSTHOG_HOST` in `.env.local` for a test project or local capture endpoint. Start the local Worker and open `/privacy?test=discard#technical` in Chrome. In Network, confirm the PostHog flags request succeeds. Open the Terms of Service link and confirm you see one `$pageview` for each route, with the query and fragment removed from `$current_url`.

Run the sign-up and waitlist journeys with test accounts. Check for `waitlist_form_succeeded` and `onboarding_completed`. Confirm signed-in events use the test account's Glendy ID and that logging out restores an anonymous ID.

With ingestion pointed at a local receiver, throw a test browser error and submit invalid input to the waitlist server function. Confirm the receiver sees a browser `$exception` and a Worker `$exception` with `source: server_function`. The Worker report should contain stack frames without the raw input. Run the app with both PostHog variables blank to check that telemetry can stay disabled.
