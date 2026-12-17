---
paths:
  - 'src/server/images.ts'
  - 'src/server/mcp/protocol.ts'
  - 'src/server/mcp/tools.ts'
  - 'scripts/verify-mcp-images.ts'
run:
  - npm run verify:mcp-images
---

# MCP image content tools

External MCP clients can fetch library uploads, style reference images, and carousel/conversion photos as resized MCP `image` content blocks (`{ type: 'image', data, mimeType }`) straight from R2 + Cloudflare Images without browser cookies.

## Sub-features

- Shared MCP image content helpers in `src/server/mcp/protocol.ts` (`imageContent`, `withContent`, `isRichResult`, `toolContent`): keep `structuredContent` and the leading JSON `text` block free of base64 while appending MCP `image` blocks.
- Server-side R2 + Cloudflare Images helper in `src/server/images.ts` (`readImageForModel`): scales down to 1280px JPEG quality 80 (white background, `anim: false`), retries once at 896px quality 65 if output exceeds 512 KiB, caps source objects at 20 MiB, and rejects non-image/SVG inputs before touching R2.
- Tools registered in `src/server/mcp/tools.ts`:
  - `get_upload` (`src/server/library/assets.ts` `getUploadImage`): owned, ready brand upload (prefers `thumbnailR2Key`, falls back to `r2Key`).
  - `get_carousel_photo` (`src/server/carousel/photos.ts` `getCarouselPhotoImage`): owned carousel/conversion photo by `photoId` + `carouselId` or `conversionId`.
  - `get_style` (shared `TOOLS` in `src/server/carousel/tools.ts`, over `styleReferencePage` in `src/server/styles/styles.ts`): returns style metadata, every reference (`references[]` with `kind` and its id, as `get_style_image` takes it, and `shown`) and their resized JPEGs inline. It pages by the shared `PageArgs` (`src/server/paging.ts`): `limit` omitted returns all, a page stops before `STYLE_PAGE_BYTES` (2 MiB) of images, and `nextCursor` continues it. The board chat runs the same tool.
  - `get_style_image` (`src/server/styles/styles.ts` `getStyleImage`): fetches one reference image of any kind (`image` including starter slides, `inspiration`, or `made` selected export ordinal).
- Per-user and per-brand authorization runs before any R2 read; unauthorized or missing IDs return `not_found` with no image block.

## Driving it

`npm run verify:mcp-images` starts an isolated local Cloudflare Worker (`vite dev` on `BETTER_AUTH_URL`, or port 3107 if `.dev.vars` is absent) backed by a fresh migrated and starter-seeded state (`scripts/verify-state.ts`). It seeds two users with OAuth Bearer grants, puts PNG fixtures into local R2, calls `initialize`, `tools/list`, `get_upload`, `get_style` (all 4 reference sources including a real starter slide, then `limit: 1` with `nextCursor` "1" and `cursor: "1"` for the other 3), `get_style_image` (all 3 kinds), and `get_carousel_photo` over HTTP `POST /api/mcp`, verifies each returned image block decodes to a valid JPEG (`ff d8 ff`) saved under `$TMPDIR/glendy-verify/mcp-images-<ts>/`, and confirms a second user's token gets `not_found` with no image block on all four tools. Pass looks like `PASS: 18 checks` and exit 0.
