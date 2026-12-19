---
paths:
  - 'src/server/library/**'
  - 'src/server/carousel/library-photos.ts'
  - 'src/routes/api/brands/**'
  - '!src/routes/api/brands/$brandId.publish-posts.ts'
  - 'src/components/carousel-editor/uploads.tsx'
  - 'src/components/uploads.tsx'
  - 'src/components/uploads-library.tsx'
  - 'src/components/uploads-detail.tsx'
  - 'src/routes/_app/uploads.tsx'
  - 'scripts/verify-mcp-uploads.ts'
  - 'scripts/verify-photo-layers.ts'
run:
  - npm run verify:flow -- --features media-library
  - 'manual: npm run verify:mcp-uploads: delete_uploads needs Vectorize, which is remote-only, so it needs a Wrangler login and a .dev.vars with a localhost BETTER_AUTH_URL'
  - 'manual: the Uploads page and the panel: upload, naming, search, rename, download, delete and the tray (below); verify:flow covers only photo layers from seeded uploads'
---

# Media library (Uploads)

A brand's images, uploaded once and found again by searching, in the carousel editor's **Uploads** tab and on the **Uploads** page in the sidebar (`/uploads`). Glendy names each upload with `claude-haiku-5-5` and indexes it in Vectorize for search by meaning. Design: `docs/design/media-library.md`.

## Sub-features

- Operations in `src/server/library/assets.ts`: `uploadBrandAsset` (raster images up to 10 MiB, SVG blocked, auto-detects PNG/JPEG/WebP dimensions when omitted), `listBrandAssets` (includes `description`, `tags` and `carouselCount`; `sort` newest or oldest, `used` any, used or unused, keyset `cursor`), `getBrandAsset` (adds `carousels`, the ones that use it), `searchBrandAssets` (`used` too), `renameUpload` (by upload id; `renameBrandAsset` is its brand-scoped adapter), `deleteBrandAssets` (permanent and idempotent: vector, R2 picture and small copy, row and analysis; returns `deleted` and `missing`; `deleteBrandAsset` delegates to it), `brandAssetFile`. `src/server/library/upload-media.ts` adds `uploadMedia` for headless/MCP clients (inline base64 up to 4 MiB or SSRF-guarded HTTPS `sourceUrl` up to 10 MiB, magic-byte sniffed, delegating directly to `uploadBrandAsset`), and `media-upload.ts` adds presigned uploads from an agent's local disk ([mcp-local-uploads.md](mcp-local-uploads.md)). `functions.ts` holds the server functions; the API routes are `src/routes/api/brands/$brandId.assets.ts` (GET list or `?q=` search, POST multipart upload), `$brandId.assets.$assetId.ts` (PATCH rename, DELETE) and `$brandId.assets.$assetId.file.ts` (the picture, `?size=small` for the small copy).
- The `ASSET_ANALYZE` Workflow (`analyze-workflow.ts`, steps in `analysis.ts`): a 1024 px WebP small copy through the `IMAGES` binding, one describe call through AI Gateway (`describeImage` in `src/server/carousel/ai.ts`), a generated name when the file name says nothing, then a `@cf/baai/bge-m3` vector upserted into `glendy-brand-assets` in the brand's namespace.
- "Used in a carousel" is read, not stored: a carousel uses an upload when its `doc` holds the id of the upload's `carousel_photo` copy (`usesPhoto` in `assets.ts`, index `carousel_photo_asset_idx`).
- The Uploads page: `src/routes/_app/uploads.tsx`, `src/components/uploads-library.tsx` (search, the All / In a carousel / Not used yet chips, the sort and brand Pickers, drop files anywhere, the numbered tray: **Make a carousel with N** calls `startScratchCarousel` with `uploadIds`, one full-bleed slide per upload, and opens the board; bulk **Delete…**) and `src/components/uploads-detail.tsx` (the detail sidebar, docked right of the grid on `lg` and a bottom sheet on phones; the grid stays live beside it: rename, size, dimensions, type, Used in links, Add to tray, Download, Delete).
- The panel: `src/components/carousel-editor/uploads.tsx` (`UploadsPanel`) over the hook, tile and menu it shares with the page in `src/components/uploads.tsx` (`useUploads`, `AssetTile`, `AssetMenu`). Tiles in two masonry columns with the name and upload time under each; three hopping brand dots (read as "Naming photo") while analysis is queued or working (polls every 2.5 s); the ⋯ menu with the name to edit in place, Download, and Delete… with a confirmation. The menu renders on `document.body` through a portal, so the canvas can't cover it.
- On slides: `src/server/carousel/library-photos.ts` (`usePhotoForCarousel` copies an upload into `carousel_photo` with origin `library`, once per conversion; `listCarouselPhotos` lists every photo of the conversion with its moment and upload name, for the layer stack and the timeline), the `pickUpload` server function, and the photo layer wiring in `src/components/carousel-editor/editor.tsx` (click, drag, the which-slide dialog, Replace).

## How to get to it (user POV)

Choose **Uploads** in the app sidebar (`/uploads`), or open any carousel in the editor (`/carousels/{conversionId}/{carouselId}`) and choose **Uploads** in the left rail.

## Driving it

`verify:flow` covers putting uploads on slides (see `features/carousels.md`, "Photo layers"), with uploads seeded in D1 and R2. It doesn't cover uploading or naming: the fake AI server has no `describe_image` answer. Drive it by hand against a local Worker with the real AI Gateway (each upload is one Haiku call, a fraction of a cent):

1. `npm run dev` (Docker running for the media container). Vectorize and Workers AI are `remote: true`, so dev writes to the real `glendy-brand-assets` index, separated by brand namespace.
2. Sign in, or skip Turnstile by inserting a `session` row and setting the `__Secure-better-auth.session_token` cookie on `localhost` to `encodeURIComponent(token + '.' + base64(HMAC-SHA256(BETTER_AUTH_SECRET, token)))`. Delete the row afterwards.
3. Open a carousel; with none in the local DB, insert a `video_conversion` (status `ready`) for one of the brand's posts and a `carousel` (status `draft`, revision 1) whose `doc` is `JSON.stringify(DEMO_CAROUSEL)` from `src/lib/landing-demo.ts`.
4. In Playwright, click **Upload files** and answer the `filechooser` event with a real picture. Expect the tile at once with the hopping dots, then a generated name within about 10 s. Check D1: `brand_asset.name`/`name_source = 'generated'`, `brand_asset_analysis.status = 'ready'` with a description, `thumbnail_r2_key` set.
5. Hover a tile, open ⋯: rename (type, Enter; `name_source = 'user'`), Download (the download's bytes match the original), Delete… → Delete (row and analysis gone, file route 404, `wrangler vectorize get-vectors glendy-brand-assets --ids <id>` empty after a minute or two).

6. On `/uploads`: switch the sort to Oldest first; open a tile for the detail sidebar, rename it there, then click another tile and expect the sidebar to switch to it; tick two tiles and **Delete…** them from the tray; tick three and **Make a carousel with 3**. Expect the board with three slides, each a full-bleed photo in tray order, and those three under **In a carousel** with the carousel under **Used in**. At 390×844 the tray stacks under two columns of tiles.

The headless side (`list_uploads` by brand with `sort`, `used`, `limit`, `cursor`; `get_photo`'s size and carousels; `update_upload`; `delete_uploads`; `create_carousel` with `uploadIds`) runs as `npm run verify:mcp-uploads` (port from `BETTER_AUTH_URL`, which must be a localhost URL; remote bindings, since deleting drops a Vectorize vector) and prints `PASS: 19 checks`. In the board chat, "Which uploads haven't been used yet? Rename the oldest, delete X, and add the next one as a slide" exercises the same tools.

Search right after an upload is unreliable for minutes: Vectorize spreads a new vector to its query replicas gradually, so a fresh asset is found by some queries and missed by others (about half at 1 minute, all by about 9). To test ranking, wait or query an asset uploaded earlier; compare against the REST API (`POST /accounts/{account}/vectorize/v2/indexes/glendy-brand-assets/query` with `Content-Type: application/json`) when in doubt.
