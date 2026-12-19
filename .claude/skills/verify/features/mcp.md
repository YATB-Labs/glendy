---
paths:
  - 'src/server/mcp/**'
  - 'src/routes/_app/mcp.tsx'
  - 'src/server/carousel/preview.ts'
  - 'src/routes/api/mcp.ts'
  - 'src/routes/api/oauth/**'
  - 'src/server/carousel/tools.ts'
  - 'src/server/carousel/ask-agent.ts'
  - 'src/server/publish/tools.ts'
  - 'src/server/paging.ts'
  - 'scripts/verify-mcp-schedule.ts'
  - 'scripts/verify-mcp-frames.ts'
  - 'scripts/verify-mcp-parallel-frames.ts'
  - 'scripts/verify-mcp-uploads.ts'
  - 'scripts/verify-mcp-styles.ts'
  - 'scripts/verify-mcp-board-ops.ts'
  - 'scripts/verify-mcp-caption.ts'
  - 'src/server/styles/edit.ts'
run:
  - npx vitest run src/server/mcp src/server/paging.test.ts src/server/library/upload-media.test.ts src/server/carousel/tools.test.ts src/server/carousel/preview.test.ts
  - npm run verify:mcp-parallel-frames
  - npm run verify:mcp-styles
  - npm run verify:mcp-frames
  - npm run verify:mcp-board-ops
  - npm run verify:mcp-schedule
  - npm run verify:mcp-caption
---

# MCP Server

Glendy's Streamable HTTP MCP endpoint (`/api/mcp`) with OAuth 2.1 + PKCE, brand-scoped prepaid external agent call metering (`src/server/mcp/brand-of.ts`), `upload_media` into Uploads, single-frame `get_frame` image rendering, and board-editing tool parity with Glendy's built-in board chat (`CHAT_TOOLS`).

## Sub-features

- `src/server/mcp/tools.ts`: composes `MCP_TOOLS` from `MCP_ONLY_TOOLS` (brands, carousels, styles, conversions, generation, exports, and the signed local-file uploads in [mcp-local-uploads.md](mcp-local-uploads.md)) and the shared board registry `TOOLS` from `src/server/carousel/tools.ts`, which also holds the image reads `get_style`, `get_frame` and `get_photo` (any photo id: an upload `as_…` or a carousel photo `ph_…`). Tool names use one verb per kind of call (`get_`, `list_`, `create_`, `update_`, `delete_`, or a named action); `protocol.test.ts` fails on any other verb. List tools page with the shared `PageArgs` in `src/server/paging.ts` (`limit` omitted for everything, `cursor`, `nextCursor` out): `get_style`, `list_uploads` and `list_posts`. A tool returns `withImages(result, images)` there; `executeMcpTool` turns the images into MCP `image` blocks, and the board chat (`runChatCall` in `src/server/carousel/takes.ts`) stores them in R2 under `askImageKey` and replays them on the next turn. The style writes are MCP-only: `create_style`, `create_starter_styles`, `update_style` (one call for title, instructions, reference images from uploads, inspiration carousels and carousels made in Glendy, over `editStyle` in `src/server/styles/edit.ts`; per-step failures come back in `failed`) and `delete_style`; `protocol.test.ts` ("style editing tools") covers them, and `npm run verify:mcp-styles` (port 3144) drives them over JSON-RPC against a fresh local Worker: it saves slide 2 of a finished carousel into a seeded "YATB" style, unlinks its inspiration carousel and copies an upload in, checks `get_style` then shows exactly the upload and that slide as JPEGs, repeats the call to show nothing changes, gets typed `failed` entries for bad steps, `not_found` for another account, one style for a repeated `create_style` `batchId`, and deletes a style. With `VERIFY_INSPIRATION_URL=<a public TikTok or Instagram carousel>` and `infisical run --env=dev --` in front, it also adds that post through real Apify (it spends Apify credit), waits for it to be ready, checks `get_style` returns every slide and unlinks it. Pass ends `PASS: verify-mcp-styles`; the JSON-RPC transcript lands in `VERIFY_MEDIA`. `CAROUSEL_TOOL_META` assigns cost (`free` vs `model`) and MCP annotations to every board tool.
- `src/server/carousel/preview.ts`: `get_frame` tool rendering one saved board frame (`frameId`) or 1-based Final Carousel slide (`slide`) through the export render route (`frameRenderUrl` / `renderFrame` in `src/server/carousel/render.ts`) and `screenshotPages` at half scale (`scale: 0.5`, JPEG quality 80 → `540×675` for 4:5, `540×540` for 1:1, `540×960` for 9:16), returned as inline MCP `image` content via `withContent` / `imageContent`, next to the frame's details (`background`, `pos`, and `layers` exactly as `get_carousel` gives them, html layers with their full markup) so one call gives an agent the picture and what it is made of. Enforces ownership via `ownedDraft`, rejects `bd_board000` (`not_found`) and empty slots (`empty_slot`), and creates no export jobs or R2 artifacts.
- `src/server/library/upload-media.ts`: `upload_media` tool accepting inline `dataBase64` (up to 4 MiB decoded) or a public HTTPS `sourceUrl` (up to 10 MiB, SSRF-guarded with manual redirects), sniffing raster image magic bytes (JPEG, PNG, WebP, GIF, AVIF), enforcing brand ownership via `ownedBrand`, and delegating directly to `uploadBrandAsset`. Returns `uploadId` (`as_...`) usable immediately in `create_frame` and `update_frame`.
- `src/server/mcp/protocol.ts`: JSON-RPC 2.0 handler (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) with structured content and `withContent` / `imageContent` image blocks. `initialize` returns `serverInfo.icons`: the transparent favicon and Android PNGs from `npm run brand:assets`, as absolute `siteConfig.url` links, so MCP clients draw the mascot with no white box.
- `src/server/mcp/http.ts` & `src/routes/api/mcp.ts`: OAuth 2.1 Bearer token validation, `WWW-Authenticate` discovery challenges, CORS headers, `MAX_MCP_BODY_BYTES = 6 MiB` stream-bounded body reader (post-auth/rate-limit), and 405 on authenticated `GET`.
- `src/server/mcp/oauth.ts`: Dynamic client registration, PKCE authorization code exchange, and Bearer token authentication.
- `src/server/mcp/brand-of.ts`: Ownership-aware brand resolution for all 46 brand-scoped MCP tools (`list_brands` is unmetered discovery); unowned targets stay uncharged and mixed-brand upload batches are rejected before mutation. Exhausted brands return `out_of_calls` pointing to `/billing?brand=<id>`.
- Hosted AI tool gating (`hostedMcpAiEnabled()` in `src/server/billing/flags.ts`): When `AI_WALLET_ENABLED` or `GLENDY_AGENT_ENABLED` is not `"true"`, `tools/list` omits the 5 pure hosted-AI tools (`convert_post`, `generate_carousel`, `retry_carousel`, `draft_caption`, `remove_captions`) and strips `styleId`/`topic` from `create_carousel`; `tools/call` blocks all 6 cases with `hosted_ai_disabled` before metering (zero external agent calls charged) while blank `create_carousel` continues working normally.
- `src/server/mcp/quota.ts`: Legacy weekly free-tier quota kept behind `BYOM_ENABLED=true` (bypassed when `BILLING_ENABLED=false` or in launch prepaid mode).

## Automated verification

```sh
npx vitest run src/server/mcp src/server/library/upload-media.test.ts src/server/carousel/tools.test.ts src/server/carousel/preview.test.ts
```

Checks:
- `src/server/mcp/protocol.test.ts`:
  - `initialize` lists four `serverInfo.icons` (`image/png`, `sizes` as `["WxH"]`); each file in `public/`, plus `apple-touch-icon.png`, has that size and alpha 0 in all four corners.
  - `tools/list` returns every tool in `listMcpTools()` with valid JSON Schema (`io: 'input'` so defaulted fields stay optional).
  - `update_carousel` advertises exactly the ops its validator accepts (one valid sample per `Op` kind plus `frame.duplicate` and `slide.addLayout`), its description names each, and `pool.add` gets an error naming `create_frame`. The accepted set is the keys of `CAROUSEL_OPS` in `src/server/carousel/tools.ts`.
  - Exact parity with `CHAT_TOOLS`: every board chat tool except interactive `ask_questions` is exposed over MCP; `ask_questions` is chat-only; `CAROUSEL_TOOL_META` matches `TOOLS` 1:1.
  - All 8 retired slide-version tools (`add_photo`, `replace_photo`, `update_layer`, `remove_layer`, `move_layer`, `edit_slide`, `list_versions`, `use_version`) are absent from `tools/list` and return `unknown_tool` (`-32602` over JSON-RPC).
  - `upload_media` → `list_uploads` → `create_frame` → `get_carousel` flow and cross-user isolation.
  - `get_frame`, `get_photo` and `get_transcript` are in both `listMcpTools()` and `CHAT_TOOLS` (the registry, not `MCP_ONLY_TOOLS`); `request_media_upload` and `finalize_media_upload` are MCP-only.
  - `get_frame` returns `content: [text, { type: "image", mimeType: "image/jpeg", data }]`, keeps base64 out of `content[0].text` and `structuredContent`, resolves by both `frameId` and 1-based `slide`, and enforces cross-user isolation.
  - End-to-end MCP workflow (`initialize` → `list_brands` → `create_carousel` → `create_frame` + `batchId` idempotency → `update_carousel` (`slide.link`) → `list_carousel_revisions` with `actor.via = "mcp"` → `undo_carousel` → cross-user `not_found`).
  - `get_brand_kit` / `update_brand_kit` (by `carouselId` or `brandId`, exactly one; update replaces the lists given), `get_carousel.brandKit`, the kit line in the chat context (`askContext`), and `create_carousel` with `styleId` (starts Glendy's first ask; cost `model` only then).
  - HTTP OAuth 2.1 challenges, CORS, and weekly quota enforcement.
- `src/server/carousel/tools.test.ts`: `create_frame` takes `frames` (at least one, no upper limit beyond the board's pool) and adds them all in one revision, returns `frameIds` in order, places frames without x/y in free board space one after another, writes nothing when one frame fails, and returns the same result for a retried `batchId`.
- `src/server/carousel/preview.test.ts`: board frame vs Final Carousel slide resolution, `empty_slot`, `bd_board000`, non-draft, cross-user isolation, `render_failed`, and `renderFrame` / `renderPhotoKey` token verification.
- `src/server/library/upload-media.test.ts`: base64/data-URI uploads, HTTPS fetch + redirects, SSRF blocking, size limits, magic-byte sniffing, and brand ownership.
- `src/server/mcp/oauth.test.ts` & `src/server/mcp/quota.test.ts`: OAuth lifecycle and quota windows.

## Live local Worker verification

Board layer ops (`layer.copy`, `layer.repeat`, `layers.align`, `layers.distribute`, `html.setText`, `html.setColor` in `update_frame`): `node scripts/verify-mcp-board-ops.ts` seeds a carousel and drives each over JSON-RPC on port 3141, then rebuilds the html layer on another slide from the full `html` that `get_carousel` returns.
`npm run verify:mcp-frames` (port 3142, `VERIFY_PORT` to change; the port must match `BETTER_AUTH_URL` in `.dev.vars`, or MCP answers 401) prints the 13 ops `tools/list` gives `update_carousel` and fails if a layer-carrying op (`pool.add`, `slide.replace`, `frame.unplace`, `layer.*`) is among them, drives `update_carousel`'s `frame.duplicate` and `slide.addLayout` (with a retried `batchId`) and a rejected `pool.add` (`invalid_input` naming `create_frame`), `create_frame` with two `frames` in one call (a `layout` frame and one with layers on top of a layout, explicit x/y and background) and its retried `batchId`, and `get_frame` (an unplaced board frame with an html layer, and slide 1; each JPEG and its details JSON saved to `VERIFY_MEDIA`) over real JSON-RPC against a fresh local Worker. It then checks there is no frame cap: 7 linked slides and 40 board frames through `create_frame`, 30 Final Carousel slots through `slot.add`, and, signed in by email code in headless Chrome, the board drawing all 40 frames and **New frame** saving a 41st (`big-board.png`, `big-board-new-frame.png` and a recording in `VERIFY_MEDIA`). `npm run verify:mcp-parallel-frames` (port 3143) reruns the 2026-12-17 `get_frame` outage: D1 binds at most 100 parameters a query, so `conversionPhotos` in `src/server/carousel/photos.ts` dedupes photo ids and queries them 99 at a time. It makes 120 photo layers through 5 parallel `create_frame` calls, then a board of 102 distinct uploads on a second grant (`MCP_LIMITER` allows 120 calls a minute per grant), and checks that `get_carousel` and parallel `get_frame` calls each answer HTTP 200, with a JPEG for each `get_frame`. Pass ends `PASS: verify-mcp-parallel-frames`. A tool that throws answers an `isError` `internal_error` result, not HTTP 500 (`executeMcpTool`; `protocol.test.ts`). `npm run verify:mcp-images` covers `get_photo` (an upload and a carousel photo) and `get_style` the same way. `npm run verify:mcp-uploads` covers the Uploads tools: `list_uploads` by `brandId` with `sort`, `used`, `limit` and `cursor`, `create_carousel` with `uploadIds`, `get_photo`'s `sizeBytes` and `carousels`, `update_upload`, and `delete_uploads` (cross-account and repeat calls land in `missing`).

`npm run verify:mcp-caption` (port 3143, `VERIFY_PORT` to change; it must equal the `BETTER_AUTH_URL` port when `.dev.vars` exists) drives `draft_caption` over real JSON-RPC: a caption for a numbered slide, `bad_slides`, `not_found`. It calls whatever gateway `.dev.vars` names, so a real caption needs the real one. `upload_media` is a shared tool too: in the board chat, "add this image to my uploads: <public https image URL>" saves it to the Uploads tab of the carousel's brand (Wikimedia blocks the fetch; picsum.photos works). The same goes for `draft_caption`: ask "write me an Instagram caption for this carousel" on a carousel with slides and the tool call lands in `carousel_message`.

Start a local Worker on a free port (e.g., `3141` with matching `BETTER_AUTH_URL` in `.dev.vars`, migrated local D1, `GLENDY_LOCAL_BINDINGS=1`) and exercise `/api/mcp` over real HTTP:

1. Unauthenticated `POST /api/mcp` returns `401` with `WWW-Authenticate: Bearer resource_metadata=...`.
2. Issue a local OAuth grant/access token (never print the token) and send real JSON-RPC calls to `POST /api/mcp`:
   - `initialize` → protocol version `2025-06-18`
   - `tools/list` → includes `upload_media`, `get_frame`, and all active lifecycle + board tools, zero retired tools
   - `tools/call` `upload_media` (base64 PNG) → `{ ok: true, uploadId: "as_...", width, height, analysis: "queued" }`
   - `tools/call` `upload_media` with private/localhost `sourceUrl` → `isError: true`, `error: "blocked_url"`
   - `tools/call` `create_carousel` → `list_uploads` (`query: null`) → `create_frame` (using `uploadId`) → `get_frame { carouselId, frameId }` → `update_frame` → `update_carousel` → `get_frame { carouselId, slide: 1 }` → `get_carousel` → verifies board edits, resolved `ph_...` photo layer, and `540×675` JPEG preview images
   - `tools/call` `create_carousel` → `get_brand_kit` / `update_brand_kit` (carouselId and brandId; other user gets `not_found`) → `get_carousel` shows `brandKit`; `create_carousel { styleId, topic }` returns an `askId`
   - `tools/call` `edit_slide` and `use_version` → JSON-RPC error `-32602` (`Unknown tool`)

## Scheduling tools

`src/server/publish/tools.ts` adds `list_post_targets`, `schedule_post` (scheduledAt required, post and job ids derived from `batchId`), `list_posts`, `reschedule_post` and `cancel_scheduled_post` to the shared registry, so the board chat and MCP both have them. Tests: `src/server/publish/tools.test.ts`. Live: `node scripts/verify-mcp-schedule.ts` (port 3144, a seeded Instagram connection with no real tokens, a ready export, every post 40+ days out and cancelled) runs real JSON-RPC and prints `PASS: 11 checks`; `--keep` leaves the Worker and the fake AI up (sign in as `dana-schedule@example.com` with the code in the server log) so the board chat can be asked to "Schedule this carousel..." and "Cancel the scheduled post" (`fake-ai.ts` scripts both).
