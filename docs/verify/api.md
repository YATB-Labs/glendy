# Public REST API

`npm run verify:api [-- <out-dir>]` starts its own `vite dev` on port 3198 (`VERIFY_PORT`) on a fresh local state with the
fake `.dev.vars` and billing on. It needs installed Chrome and `curl`, and takes about half a minute. With an output folder
it saves screenshots, a video of each browser, the OpenAPI spec, and `curl.md`: every call with its answer.

## What it checks

- **Keys:** `/mcp` makes a key and shows it once. The list has its prefix, team, scopes and dates. D1 has its SHA-256 hash, and the key is in neither D1 nor the server's log.
- **Requests:** the rate limit headers, `X-Request-Id` sent and made up, no cookie set, and one MCP call counted for each request that runs.
- **`Idempotency-Key`:** a `POST` sent again gets the same bytes with `Idempotency-Replayed: true`, and D1 still has one row. The same key with another body gets 422.
- **Errors:** 400, 401, 403, 404, 422 and 429, each as `application/problem+json`. The cookies of a signed-in browser get 401.
- **No YouTube:** the team has a YouTube channel, a video, a sync and a post that goes to YouTube and Instagram. No list has any of them, and the post and the video get 404 by id.
- **Roles and scopes:** a member's key with every scope gets 403 for billing and invites. Once its owner is an admin, it reads billing. A key with only `read` gets 403 for a write.
- **Docs:** the spec needs no key, and `/docs/api` has each of its endpoints. Those behind a feature flag that is not on for everyone have a "Limited access" label, and answer 403 `feature_not_enabled` without the flag. Nothing scrolls sideways on a phone, or in Arabic.
- **Revoke:** an owner or admin sees and revokes the team's keys, and a member only their own. The next request gets 401, and `api_key_event` has the key's creation, its write and its end.

`src/server/api/routes.test.ts` guards parity: every MCP tool has one route, or a reason in `NOT_IN_API`. `http.test.ts` calls every list route and every YouTube path.

## Gotchas

- The keys are blurred in the pictures, and curl reads them from stdin, so `curl.md` can be shared.
- The YouTube and Instagram accounts are rows in D1, with no real login. Nothing is posted.
- The member joins through a row in D1. `verify:team` covers invites.
- To check the spec with another tool: `npx @redocly/cli lint <out-dir>/openapi.json`.
