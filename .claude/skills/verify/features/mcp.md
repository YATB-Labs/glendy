---
paths:
  - 'src/server/mcp/**'
  - 'src/routes/api/mcp.ts'
  - 'src/routes/api/oauth/**'
run:
  - npx vitest run src/server/mcp/protocol.test.ts src/server/library/upload-media.test.ts
  - 'manual: live POST /api/mcp flow (upload_media -> find_uploads -> create_frame -> get_carousel, plus SSRF check)'
---

# Remote MCP server (`/api/mcp`)

OAuth 2.1 protected Streamable HTTP MCP server (`src/server/mcp/http.ts`, `protocol.ts`, `tools.ts`, `oauth.ts`, `quota.ts`) exposing Glendy's brand, Uploads, carousel, style, conversion, and export tools.

## Sub-features

- **Auth & transport**: OAuth 2.1 Bearer tokens (`Authorization: Bearer glendy_at_...`), 401 `WWW-Authenticate` discovery challenge, `MAX_MCP_BODY_BYTES = 6 MiB` stream-bounded body reader (applied only after token auth and `MCP_LIMITER`).
- **Media upload (`upload_media`)**: `src/server/library/upload-media.ts` registered in `LIFECYCLE_TOOLS` (`src/server/mcp/tools.ts`). Accepts inline `dataBase64` (up to 4 MiB decoded) or a public HTTPS `sourceUrl` (up to 10 MiB, SSRF-guarded with manual redirects), sniffs raster image magic bytes (JPEG, PNG, WebP, GIF, AVIF), enforces brand ownership via `ownedBrand`, and delegates to `uploadBrandAsset` so R2 storage, naming, AI description, and Vectorize indexing match web uploads. Returns `uploadId` (`as_...`) usable immediately in `create_frame`, `update_frame`, `add_photo`, and `replace_photo`.

## Driving it locally

1. Migrate a local D1 state (`wrangler d1 migrations apply DB --local --persist-to <state-dir>`), seed a `user`, `brand`, `mcp_oauth_client`, and `mcp_oauth_grant` (storing `sha256(accessToken)` in `access_token_hash`), and start `GLENDY_LOCAL_BINDINGS=1 VERIFY_STATE=<state-dir> npx vite dev --port <port> --strictPort`.
2. Verify `GET /api/mcp` without a token returns `401` with `WWW-Authenticate: Bearer resource_metadata=...`.
3. Send JSON-RPC `POST /api/mcp` calls with `Authorization: Bearer <token>`:
   - `initialize` and `tools/list` (confirm `upload_media` is listed with `inputSchema.type === "object"`).
   - `tools/call` `upload_media` with a base64 PNG → expect `{ ok: true, uploadId: "as_...", width, height, analysis: "queued" }`.
   - `tools/call` `upload_media` with `sourceUrl: "http://127.0.0.1:<port>/api/mcp"` → expect `isError: true`, `error: "blocked_url"`.
   - `tools/call` `create_carousel`, then `find_uploads` (`query: null`) → expect the returned `uploadId` in `uploads`.
   - `tools/call` `create_frame` with a photo layer referencing `photoId: uploadId`, then `get_carousel` → expect the photo layer resolved to a `ph_...` carousel photo id.
