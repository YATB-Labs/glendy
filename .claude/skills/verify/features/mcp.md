---
paths:
  - 'src/server/mcp/**'
  - 'src/routes/api/mcp.ts'
  - 'src/server/carousel/tools.ts'
  - 'src/server/carousel/ask-agent.ts'
run:
  - npx vitest run src/server/mcp src/server/carousel/tools.test.ts
---

# MCP Server

Glendy's Streamable HTTP MCP endpoint (`/api/mcp`) with OAuth 2.1 + PKCE, weekly free-tier quotas, and board-editing tool parity with Glendy's built-in board chat (`CHAT_TOOLS`).

## Sub-features

- `src/server/mcp/tools.ts`: composes `MCP_TOOLS` from `LIFECYCLE_TOOLS` (brands, carousels, styles, conversions, generation, photos, exports) and the shared board registry `TOOLS` from `src/server/carousel/tools.ts`. `CAROUSEL_TOOL_META` assigns cost (`free` vs `model`) and MCP annotations to every board tool.
- `src/server/mcp/protocol.ts`: JSON-RPC 2.0 handler (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) with structured content responses.
- `src/server/mcp/http.ts` & `src/routes/api/mcp.ts`: OAuth 2.1 Bearer token validation, `WWW-Authenticate` discovery challenges, CORS headers, and 405 on authenticated `GET`.
- `src/server/mcp/oauth.ts`: Dynamic client registration, PKCE authorization code exchange, and Bearer token authentication.
- `src/server/mcp/quota.ts`: Weekly free-tier call quota enforcement (skipped for discovery/invalid calls and when `BILLING_ENABLED=false`).

## Automated verification

```sh
npx vitest run src/server/mcp src/server/carousel/tools.test.ts
```

Checks:
- `src/server/mcp/protocol.test.ts`:
  - `tools/list` returns every tool in `listMcpTools()` with valid JSON Schema (`io: 'input'` so defaulted fields stay optional).
  - Exact parity with `CHAT_TOOLS`: every board chat tool except interactive `ask_questions` is exposed over MCP; `ask_questions` is chat-only; `CAROUSEL_TOOL_META` matches `TOOLS` 1:1.
  - All 8 retired slide-version tools (`add_photo`, `replace_photo`, `update_layer`, `remove_layer`, `move_layer`, `edit_slide`, `list_versions`, `use_version`) are absent from `tools/list` and return `unknown_tool` (`-32602` over JSON-RPC).
  - End-to-end MCP workflow (`initialize` → `list_brands` → `create_carousel` → `create_frame` + `batchId` idempotency → `set_carousel_slide` → `list_carousel_revisions` with `actor.via = "mcp"` → `undo_carousel` → cross-user `not_found`).
  - HTTP OAuth 2.1 challenges, CORS, and weekly quota enforcement.
- `src/server/mcp/oauth.test.ts` & `src/server/mcp/quota.test.ts`: OAuth lifecycle and quota windows.

## Live local Worker verification

Start a local Worker on a free port (e.g., `3141` with matching `BETTER_AUTH_URL` in `.dev.vars`, migrated local D1) and exercise `/api/mcp` over real HTTP:

1. Unauthenticated `POST /api/mcp` returns `401` with `WWW-Authenticate: Bearer resource_metadata=...`.
2. Issue a local OAuth grant/access token (never print the token) and send real JSON-RPC calls to `POST /api/mcp`:
   - `initialize` → protocol version `2025-06-18`
   - `tools/list` → 29 tools (18 lifecycle + 11 shared board tools), zero retired tools
   - `tools/call` `create_carousel` → `create_frame` → `update_frame` → `set_carousel_slide` → `get_carousel` → verifies board edits land and are readable
   - `tools/call` `edit_slide` and `use_version` → JSON-RPC error `-32602` (`Unknown tool`)
