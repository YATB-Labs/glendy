---
paths:
  - 'src/server/mcp/analytics.ts'
  - 'scripts/verify-mcp-analytics.ts'
run:
  - npx vitest run src/server/mcp/analytics.test.ts
  - npm run verify:mcp-analytics
---

# MCP Analytics in PostHog

`src/server/mcp/analytics.ts` sends PostHog MCP Analytics events for `/api/mcp` through `PostHogMCP` from `@posthog/mcp`, its custom-dispatcher API. It uses the same `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN` and `VITE_PUBLIC_POSTHOG_HOST` as `src/server/posthog.ts`, and does nothing when either is blank. `protocol.ts` calls it inline only to add the `context` argument to `tools/list` and strip it from `tools/call` arguments. `http.ts` sends the request's events in `waitUntil` after the response is built.

Events: `$mcp_initialize`, `$mcp_tools_list`, `$mcp_tool_call` (with an `$exception` for each failed call), and `$mcp_unknown_tool`. `distinct_id` is the Glendy user id. `$session_id` is `ses_` plus the first 32 hex characters of the SHA-256 of the `Mcp-Session-Id` header, or of the OAuth grant id when there is none.

## Automated verification

`npm run verify:mcp-analytics` (port 3145, or `BETTER_AUTH_URL` from `.dev.vars`) starts a local capture receiver and a fresh local Worker with PostHog pointed at it. No event goes to a real PostHog project. It runs initialize, tools/list, a call with intent and model, an invalid call, an unknown tool, a batch, and `request_media_upload`. It checks the events, then the docs' verification query (every `missing_` and `bad_` count is 0), and that no upload signature, OAuth token or session header was sent. Then it restarts the Worker with both PostHog variables blank and checks that nothing is sent, `tools/list` has no `context`, and tool results match the first run byte for byte. Pass ends `PASS: verify-mcp-analytics`. The proof directory (`VERIFY_MEDIA`) holds `events.json`, `verification-query.json`, and `transcript.json`.

## Manual check against PostHog

With a test project's token and host in `.env.local`, connect an MCP client to the local Worker and call a few tools. In PostHog, open MCP Analytics, or run the verification query from https://posthog.com/docs/mcp-analytics/installation/other-languages as an SQL insight.
