---
paths:
  - 'src/server/library/media-upload.ts'
  - 'src/routes/api/media-uploads/$token.ts'
  - 'src/server/signing.ts'
  - 'scripts/verify-mcp-local-uploads.ts'
run:
  - npx vitest run src/server/library/media-upload.test.ts src/server/mcp/protocol.test.ts
  - npm run verify:mcp-local-uploads
---

# MCP local file uploads (signed Glendy PUT)

An agent with an image on its own disk uploads it without base64 and without a public URL: `request_media_upload` -> `curl -X PUT --upload-file` to a signed Glendy URL -> `finalize_media_upload`. MCP clients only (`MCP_ONLY_TOOLS` in `src/server/mcp/tools.ts`): the board chat has no local disk. It needs no Cloudflare API token: the URL is signed with `signUntil` (`src/server/signing.ts`, a key derived from `TOKEN_ENCRYPTION_KEY`) and the bytes go through the `MEDIA` binding.

## Sub-features

- `src/server/library/media-upload.ts`:
  - `requestMediaUpload`: brand ownership (`ownedBrand`; `carouselId` resolves through `inUploadBrand` in `src/server/carousel/tools.ts`), 1-20 files, `image/jpeg|png|webp|gif|avif` and 1 byte-10 MiB in the zod schema, `MEDIA_UPLOAD_LIMITER` per user (`rate_limited`), one library row per file (`brandAssetRow` in `assets.ts`, status `uploading`, so `listBrandAssets`, `find_uploads`, `get_upload` and photo layers don't see it yet), one signed PUT URL per file to `/api/media-uploads/<assetId>` on `BETTER_AUTH_URL` (the asset id is the `uploadToken`), expiring after 15 min, and `curlExample` for the first file with its `fileName` as the path.
  - `receiveMediaUpload` (route `src/routes/api/media-uploads/$token.ts`): `forbidden` (403) for a bad or expired signature, `closed` (409) once the row is no longer `uploading`, `wrong_content_type` (415) when the header differs from the declared type, `size_mismatch` (400) unless the body is exactly the declared size; otherwise it stores the body at `staging/<brandId>/<assetId>` in `MEDIA`. A retried PUT overwrites it.
  - `finalizeMediaUpload`: per token, `not_found` for another user's row or a brand no longer owned; a claim that moves the row `uploading` -> `processing` (taken over after 2 min) so concurrent finalizes answer `in_progress` and PUTs answer `closed`; the staged object from `MEDIA` (`not_uploaded`, or `expired` 15 min after the request; the row goes back to `uploading`); exact size (`size_mismatch`), magic bytes equal to the declared type (`invalid_image`), and a full decode through `env.IMAGES` (thumbnail transcode; `invalid_image`), which also gives width and height; then the picture goes to the row's `r2_key`, the row becomes `ready` with `created_at` set to now and `startAnalysis` names and indexes it, as for `upload_media`. Rejections set `failed` and `error_code` and repeat; a ready row repeats the same `uploadId`. The staged object is deleted either way.
  - `pruneMediaUploads`: the five-minute cron deletes `uploading`, `processing` and `failed` library rows older than 7 days, and any picture a stopped finalize stored for them. Staged objects expire by the bucket's lifecycle rule (`staging/`, 1 day).
- Config: `TOKEN_ENCRYPTION_KEY` and `BETTER_AUTH_URL` (already required), the `MEDIA` binding, rate limit `MEDIA_UPLOAD_LIMITER`. No Cloudflare API token.

## Automated verification

`npx vitest run src/server/library/media-upload.test.ts src/server/mcp/protocol.test.ts`: the signed URL and curl command, a full 20-file request (the test database refuses queries over D1's 100 bound parameters, as D1 does), PUT checks (forged, expired, wrong type, too short, too long, closed after finalize, retry overwrites), per-file results, idempotent finalize, stored rejections (renamed non-image, corrupt, type mismatch), cross-user `not_found`, `expired`, `in_progress`, the rate limit, pruning, sort order by finalize time, that a pending upload stays out of the library, and that both tools are in `listMcpTools()` and not in `CHAT_TOOLS`.

## Live verification

`npm run verify:mcp-local-uploads` needs `.dev.vars` from `npm run env:pull` (the AI Gateway token for naming and indexing) and the Wrangler login for remote AI and Vectorize. It swaps `BETTER_AUTH_URL` to `http://localhost:3143` for the run (the upload URLs and preview_frame's render route use it) and restores `.dev.vars` on exit. Over real JSON-RPC as an external MCP client it uploads a real JPEG (`public/starter-styles/scrapbook-editorial/slide-02.jpg`) and PNG (`public/brand/glendy-1024.png`) by running the returned `curlExample` as given, finalizes twice (same ids), reads both back with `get_upload`, waits for `find_uploads` to find the PNG by meaning (about 15 s), puts both on a frame with `create_frame` and renders it with `preview_frame` (JPEGs in `VERIFY_MEDIA`), then requests, PUTs and finalizes a full batch of 20. Then the negatives: `invalid_input` for `image/svg+xml` and for 10 MiB + 1; 415 for a wrong content-type header, 400 for a different-size file, 403 for a forged signature and for a 1-second URL used after expiry; `invalid_image` for a truncated JPEG and a text file renamed to `.jpg`; `not_found` when another user finalizes the token; 409 for a PUT after finalize; and a token minted for a second brand landing only there. Pass ends with `ALL PASS`.
