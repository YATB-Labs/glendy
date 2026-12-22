# MCP video upload and publishing

An agent with a video on its own disk uploads it and posts it: `request_media_upload` -> the returned `uploadCommand` -> `finalize_media_upload` -> `schedule_post` with `mediaIds`. Images through the same two upload tools are in [mcp-local-uploads.md](mcp-local-uploads.md). The upload tools are MCP only. The board chat has the posting tools, with `mediaIds` hidden (`FILLED` in `src/server/carousel/ask-agent.ts`).

## Sub-features

- `src/server/publish/agent-upload.ts`:
  - `requestVideoUpload`: opens the composer's R2 multipart upload (`startUpload`) and signs one URL for all of the file's parts, for 6 hours. The `uploadToken` is the `media` id, and an image's starts with `as_`.
  - `receiveVideoPart` (the signed branch of `src/routes/api/media/$mediaId.parts.$partNumber.ts`): `forbidden` (403) for a bad or expired signature, `bad_part` (400) unless the part has its exact size. The body streams to R2. The etag stays in the metadata of an empty object under `staging/<brandId>/<mediaId>/`, so the agent has nothing to collect. The bucket's lifecycle rule removes these after a day, so a video must be finalized within a day of its upload.
  - `finalizeVideoUpload`: `not_uploaded` with `missingParts`, `invalid_video` for a file that is no MP4 or MOV or that ffmpeg can't read, `processing_failed` when the container fails (the parts stay joined, so finalizing again only reads the file again). The length comes from ffprobe. The size comes from the first frame, so a rotated phone video has its size as shown. That frame is also the poster.
  - `withUploadedCover`: a `cover` that names a picture in Uploads (`as_…`) becomes a JPEG `media` row of the brand, one per upload.
  - `pruneVideoUploads`: the five-minute cron removes `media` rows still `uploading` after 7 days, and their files. That includes the composer's.
- `src/server/publish/tools.ts`: `list_post_targets` and `schedule_post` take `carouselId` or `mediaIds`, exactly one. `list_posts` takes `carouselId` or `brandId`.

## Automated verification

`npx vitest run src/server/publish/agent-upload.test.ts src/server/publish/tools.test.ts`: parts out of order and repeated, forged and expired URLs, wrong part sizes, a lost answer from R2, two finalizes at once, a failed container and then a retry, invalid files, another user, pruning, covers, and scheduling by `mediaIds`.

`npm run verify:mcp-video` (port 3151, `VERIFY_PORT` to change; Docker must run) takes about a minute and prints `ALL PASS: 32 checks`. It starts the fake Meta, TikTok and AI servers on the next four ports, so it can run beside `verify:flow`. Over JSON-RPC, with billing on:

1. It uploads a 26 MiB MP4 with the returned command and compares the stored bytes with the file.
2. It posts now to Instagram (a trial Reel with a cover from Uploads) and to Facebook, and compares the bytes that each platform received. TikTok answers `pending_review`.
3. It schedules a post, checks that a cron sweep leaves it alone, marks it due, and checks that the next sweep publishes it once.
4. It sets `TIKTOK_DIRECT_POST_AUDITED=true` and posts to TikTok.
5. It checks another user's `not_found` and that calls past the weekly free limit are refused.

Screenshots and a recording of the calendar go to `VERIFY_MEDIA`.
