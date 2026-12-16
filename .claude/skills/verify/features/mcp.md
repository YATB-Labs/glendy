---
paths:
  - 'src/server/mcp/**'
  - 'src/routes/api/mcp.ts'
  - 'src/routes/api/oauth/**'
  - 'src/server/carousel/tools.ts'
  - 'src/server/carousel/ask-agent.ts'
run:
  - npx vitest run src/server/mcp src/server/library/upload-media.test.ts src/server/carousel/tools.test.ts
---

# MCP Server

Glendy's Streamable HTTP MCP endpoint (`/api/mcp`) with OAuth 2.1 + PKCE, weekly free-tier quotas, `upload_media` into Uploads, and board-editing tool parity with Glendy's built-in board chat (`CHAT_TOOLS`).

## Sub-features

- `src/server/mcp/tools.ts`: composes `MCP_TOOLS` from `LIFECYCLE_TOOLS` (brands, carousels, styles, uploads, conversions, generation, photos, exports) and the shared board registry `TOOLS` from `src/server/carousel/tools.ts`. `CAROUSEL_TOOL_META` assigns cost (`free` vs `model`) and MCP annotations to every board tool.
- `src/server/library/upload-media.ts`: `upload_media` tool accepting inline `dataBase64` (up to 4 MiB decoded) or a public HTTPS `sourceUrl` (up to 10 MiB, SSRF-guarded with manual redirects), sniffing raster image magic bytes (JPEG, PNG, WebP, GIF, AVIF), enforcing brand ownership via `ownedBrand`, and delegating directly to `uploadBrandAsset`. Returns `uploadId` (`as_...`) usable immediately in `create_frame` and `update_frame`.
- `src/server/mcp/protocol.ts`: JSON-RPC 2.0 handler (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) with structured content responses.
- `src/server/mcp/http.ts` & `src/routes/api/mcp.ts`: OAuth 2.1 Bearer token validation, `WWW-Authenticate` discovery challenges, CORS headers, `MAX_MCP_BODY_BYTES = 6 MiB` stream-bounded body reader (post-auth/rate-limit), and 405 on authenticated `GET`.
- `src/server/mcp/oauth.ts`: Dynamic client registration, PKCE authorization code exchange, and Bearer token authentication.
- `src/server/mcp/quota.ts`: Weekly free-tier call quota enforcement (skipped for discovery/invalid calls and when `BILLING_ENABLED=false`).

## Automated verification

```sh
npx vitest run src/server/mcp src/server/library/upload-media.test.ts src/server/carousel/tools.test.ts
```

Checks:
- `src/server/mcp/protocol.test.ts`:
  - `tools/list` returns every tool in `listMcpTools()` with valid JSON Schema (`io: 'input'` so defaulted fields stay optional).
  - Exact parity with `CHAT_TOOLS`: every board chat tool except interactive `ask_questions` is exposed over MCP; `ask_questions` is chat-only; `CAROUSEL_TOOL_META` matches `TOOLS` 1:1.
  - All 8 retired slide-version tools (`add_photo`, `replace_photo`, `update_layer`, `remove_layer`, `move_layer`, `edit_slide`, `list_versions`, `use_version`) are absent from `tools/list` and return `unknown_tool` (`-32602` over JSON-RPC).
  - `upload_media` → `find_uploads` → `create_frame` → `get_carousel` flow and cross-user isolation.
  - End-to-end MCP workflow (`initialize` → `list_brands` → `create_carousel` → `create_frame` + `batchId` idempotency → `set_carousel_slide` → `list_carousel_revisions` with `actor.via = "mcp"` → `undo_carousel` → cross-user `not_found`).
  - HTTP OAuth 2.1 challenges, CORS, and weekly quota enforcement.
- `src/server/library/upload-media.test.ts`: base64/data-URI uploads, HTTPS fetch + redirects, SSRF blocking, size limits, magic-byte sniffing, and brand ownership.
- `src/server/mcp/oauth.test.ts` & `src/server/mcp/quota.test.ts`: OAuth lifecycle and quota windows.

## Live local Worker verification

Start a local Worker on a free port (e.g., `3141` with matching `BETTER_AUTH_URL` in `.dev.vars`, migrated local D1, `GLENDY_LOCAL_BINDINGS=1`) and exercise `/api/mcp` over real HTTP:

1. Unauthenticated `POST /api/mcp` returns `401` with `WWW-Authenticate: Bearer resource_metadata=...`.
2. Issue a local OAuth grant/access token (never print the token) and send real JSON-RPC calls to `POST /api/mcp`:
   - `initialize` → protocol version `2025-06-18`
   - `tools/list` → includes `upload_media` and all active lifecycle + board tools, zero retired tools
   - `tools/call` `upload_media` (base64 PNG) → `{ ok: true, uploadId: "as_...", width, height, analysis: "queued" }`
   - `tools/call` `upload_media` with private/localhost `sourceUrl` → `isError: true`, `error: "blocked_url"`
   - `tools/call` `create_carousel` → `find_uploads` (`query: null`) → `create_frame` (using `uploadId`) → `update_frame` → `set_carousel_slide` → `get_carousel` → verifies board edits and resolved `ph_...` photo layer
   - `tools/call` `edit_slide` and `use_version` → JSON-RPC error `-32602` (`Unknown tool`)
