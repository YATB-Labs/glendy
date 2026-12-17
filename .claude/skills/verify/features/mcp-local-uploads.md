---
paths:
  - 'src/server/library/media-upload.ts'
  - 'src/server/library/presign.ts'
  - 'scripts/verify-mcp-local-uploads.ts'
run:
  - npx vitest run src/server/library/media-upload.test.ts src/server/library/presign.test.ts src/server/mcp/protocol.test.ts
  - npm run verify:mcp-local-uploads
---

# MCP local file uploads (presigned R2 PUT)

An agent with an image on its own disk uploads it without base64 and without a public URL: `request_media_upload` -> `curl -X PUT --upload-file` straight to R2 -> `finalize_media_upload`. MCP clients only (`MCP_ONLY_TOOLS` in `src/server/mcp/tools.ts`): the board chat has no local disk.

## Sub-features

- `src/server/library/presign.ts`: AWS SigV4 query-string presigning with WebCrypto. Every header passed is signed, so a PUT URL that signs `content-type` and `content-length` uploads one file only. Tested against AWS's published example signature.
- `src/server/library/media-upload.ts`:
  - `requestMediaUpload`: brand ownership (`ownedBrand`; `carouselId` resolves through `inUploadBrand` in `src/server/carousel/tools.ts`), 1-20 files, `image/jpeg|png|webp|gif|avif` and 1 byte-10 MiB in the zod schema, `MEDIA_UPLOAD_LIMITER` per user (`rate_limited`), one `media_upload` row per file (token `mu_…`, the brand, a pre-assigned asset id, `expiresAt` now + 15 min), one presigned PUT per file to `staging/<brandId>/<token>`, and `curlExample` for the first file with its `fileName` as the path. `unavailable` when the `UPLOAD_STAGING_*` env is missing.
  - `finalizeMediaUpload`: per token, `not_found` for another user's token or a brand no longer owned; a D1 claim (`claimed_at`, 2 min) so concurrent finalizes answer `in_progress`; a presigned GET of the staged object (`not_uploaded`, or `expired` past `expiresAt`); exact size (`size_mismatch`), magic bytes equal to the declared type (`invalid_image`), and a full decode through `env.IMAGES` (thumbnail transcode; `invalid_image`), which also gives width and height; then `uploadBrandAsset` with the pre-assigned id (naming and Vectorize indexing as `upload_media`). Rejections are stored (`error_code`) and repeat; success stores `finalized_at` and repeats the same `uploadId`. The staged object is deleted either way.
  - `pruneMediaUploads`: the five-minute cron deletes `media_upload` rows older than 7 days. Staging objects expire by the bucket's lifecycle rule (`staging/`, 1 day).
- Config: vars `UPLOAD_STAGING_ENDPOINT`, `UPLOAD_STAGING_BUCKET` (`glendy-upload-staging`; Infisical dev overrides to `glendy-upload-staging-dev`), secrets `UPLOAD_STAGING_ACCESS_KEY_ID`, `UPLOAD_STAGING_SECRET_ACCESS_KEY` (an R2 account API token scoped to the bucket), rate limit `MEDIA_UPLOAD_LIMITER`.

## Automated verification

`npx vitest run src/server/library/media-upload.test.ts src/server/library/presign.test.ts src/server/mcp/protocol.test.ts`: signatures, the curl command, per-file results, idempotent finalize, stored rejections (renamed non-image, corrupt, type mismatch, size mismatch), cross-user `not_found`, `expired`, `in_progress`, the rate limit, row pruning, and that both tools are in `listMcpTools()` and not in `CHAT_TOOLS`.

## Live verification

`npm run verify:mcp-local-uploads` needs `.dev.vars` from `npm run env:pull` (the real dev bucket credentials) and the Wrangler login for remote AI and Vectorize. It swaps `BETTER_AUTH_URL` to `http://localhost:3143` for the run (preview_frame screenshots the render route there) and restores `.dev.vars` on exit. Over real JSON-RPC as an external MCP client it uploads a real JPEG (`public/starter-styles/scrapbook-editorial/slide-02.jpg`) and PNG (`public/brand/glendy-1024.png`) by running the returned `curlExample` as given, finalizes twice (same ids), reads both back with `get_upload`, waits for `find_uploads` to find the PNG by meaning (about 15 s), puts both on a frame with `create_frame` and renders it with `preview_frame` (JPEGs in `VERIFY_MEDIA`). Then the negatives: `invalid_input` for `image/svg+xml` and for 10 MiB + 1; R2 403s for a wrong content-type header, a different-size file and a 1-second URL used after expiry; `invalid_image` for a truncated JPEG and a text file renamed to `.jpg`; `not_found` when another user finalizes the token; and a token minted for a second brand landing only there. Pass ends with `ALL PASS`.
