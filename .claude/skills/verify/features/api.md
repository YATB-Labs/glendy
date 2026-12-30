---
paths:
  - 'src/server/api/**'
  - 'src/lib/api-keys.ts'
  - 'src/components/api-keys.tsx'
  - 'src/routes/api/v1.$.ts'
  - 'src/routes/docs/api.tsx'
  - 'src/server/mcp/tools.ts'
  - 'src/server/mcp/brand-of.ts'
  - 'src/server/social/youtube-data.ts'
  - 'scripts/verify-api.ts'
run:
  - npx vitest run src/server/api
  - npm run verify:api
---

# Public REST API

`/api/v1/*`, its API keys on `/mcp`, the docs page at `/docs/api`, and the OpenAPI 3.1 spec at `/api/v1/openapi.json`. Each route runs a tool of the MCP server.

Proof: a key shows once and D1 has only its hash. A `POST` sent again with its `Idempotency-Key` gets the same answer and makes nothing. A member's key gets 403 for billing and invites, and a read key for a write. Nothing of a connected YouTube channel is in any answer. A revoked key gets 401. An owner sees and revokes a member's key. `routes.test.ts` fails when a tool has neither a route nor a reason in `NOT_IN_API`.

Details: [docs/verify/api.md](../../../../docs/verify/api.md)
