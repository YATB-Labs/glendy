---
paths:
  - 'src/server/mcp/**'
  - 'src/server/carousel/preview.ts'
  - 'src/routes/api/mcp.ts'
  - 'src/routes/api/oauth/**'
  - 'src/routes/oauth.authorize.tsx'
  - 'src/routes/_app/mcp.tsx'
run:
  - npx vitest run src/server/mcp/protocol.test.ts src/server/carousel/preview.test.ts
---

# Remote MCP server & frame previews

External MCP clients connect to `POST /api/mcp` with an OAuth 2.1 Bearer token (`src/server/mcp/oauth.ts`, `src/server/mcp/http.ts`, `src/server/mcp/protocol.ts`, `src/server/mcp/tools.ts`).

## Sub-features

- **Protocol & tool catalog (`src/server/mcp/protocol.ts`, `tools.ts`):** Stateless Streamable HTTP JSON-RPC 2.0 (`initialize`, `ping`, `tools/list`, `tools/call`, batches up to 25). Tools that return images attach MCP `type: "image"` blocks via `withMcpImages` / `mcpImageContent` while keeping `content[0].text` and `structuredContent` metadata-only (no base64).
- **Single-frame preview (`preview_frame`, `src/server/carousel/preview.ts`):** Renders one saved board frame (`frameId`) or 1-based Final Carousel slide (`slide`) through the export render route (`frameRenderUrl` / `renderFrame` in `src/server/carousel/render.ts`) and `screenshotPages` at half scale (`scale: 0.5`, JPEG quality 80 → `540×675` for 4:5, `540×540` for 1:1, `540×960` for 9:16). Enforces ownership via `ownedDraft`, rejects `bd_board000` (`not_found`) and empty slots (`empty_slot`), and creates no export jobs or R2 artifacts.

## Verifying `preview_frame` end to end locally

1. Start a local Worker on a free port with migrated D1 and `.dev.vars` (`BETTER_AUTH_URL=http://localhost:<port>`).
2. Authenticate an MCP OAuth grant (`mcp_oauth_grant` with `resource = "http://localhost:<port>/api/mcp"` and `sha256` hash of a `glendy_at_...` token).
3. Send JSON-RPC `tools/call` requests to `POST /api/mcp`:
   - `create_carousel` → `create_frame` (with background, shapes, text) → `preview_frame { carouselId, frameId }`.
   - Confirm `content[0].type === "text"` (no base64), `content[1].type === "image"`, `mimeType === "image/jpeg"`, decoded JPEG dimensions `540 × 675` (for 4:5), and `structuredContent.slide === null`.
   - `set_carousel_slide` (`link` to `toIndex: 0`) → `update_frame` → `preview_frame { carouselId, slide: 1 }`.
   - Confirm `structuredContent.slide === 1`, updated layout/copy in the decoded JPEG, and `carousel_export` count remains 0.
4. Run `npm run verify:flow -- --features carousels,takes` when `browser.ts`, `render.ts`, or the render route changed, to confirm export, draft, and take rendering remain intact.
