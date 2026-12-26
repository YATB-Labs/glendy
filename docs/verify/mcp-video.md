# MCP video upload and publishing

An agent uploads a video from its own disk and posts it: `request_media_upload` -> the returned `uploadCommand` -> `finalize_media_upload` -> `schedule_post` with `mediaIds`. For a video at a public URL, it gives `videoUrls` in place of `files` and skips the `uploadCommand`. Images through the same two upload tools are in [mcp-local-uploads.md](mcp-local-uploads.md). The upload tools are MCP only. The board chat has the posting tools, with `mediaIds` hidden (`FILLED` in `src/server/carousel/ask-agent.ts`).

## Sub-features

- `src/server/publish/agent-upload.ts`:
  - `requestVideoUpload`: opens the composer's R2 multipart upload (`startUpload`) and signs one URL for all of the file's parts, for 6 hours. The `uploadToken` is the `media` id, and an image's starts with `as_`.
  - `receiveVideoPart` (the signed branch of `src/routes/api/media/$mediaId.parts.$partNumber.ts`): `forbidden` (403) for a bad or expired signature, `bad_part` (400) unless the part has its exact size. The body streams to R2. The etag stays in the metadata of an empty object under `staging/<brandId>/<mediaId>/`, so the agent has nothing to collect. The bucket's lifecycle rule removes these after a day, so a video must be finalized within a day of its upload.
  - `finalizeVideoUpload`: `not_uploaded` with `missingParts`, `invalid_video` for a file that is no MP4 or MOV or that ffmpeg can't read, `processing_failed` when the container fails (the parts stay joined, so finalizing again only reads the file again). The length comes from ffprobe. The size comes from the first frame, so a rotated phone video has its size as shown. That frame is also the poster.
  - A `media` row still `uploading` with no `upload_id` is a video from a URL. `finalizeVideoUpload` waits up to 20 seconds per call for its download, then reads the file in the same way. At most 10 downloads run at once in production (`concurrency` in `wrangler.jsonc`; local dev ignores it), and the rest wait in line.
  - `withUploadedCover`: a `cover` that names a picture in Uploads (`as_…`) becomes a JPEG `media` row of the brand, one per upload.
  - `pruneVideoUploads`: the five-minute cron removes `media` rows still `uploading` after 7 days, and their files. That includes the composer's.
- `src/server/publish/import-video.ts` (`VideoImportWorkflow`, binding `VIDEO_IMPORT`):
  - `startVideoImports`: adds a `media` row per URL and starts one Workflow instance with the same id. It answers `rate_limited` past 20 videos an hour per brand that never became ready. The instance's status and output are the only record of the download, so there is no new column.
  - `downloadVideo`: reads the file into an R2 multipart upload, 8 MiB at a time, so it needs no `content-length`. It checks the first bytes before it stores anything, and it stops at 1 GiB. A host that is down, busy or cut off is tried 3 times. `blocked_url`, `too_large`, `invalid_video` (such as a web page) and other HTTP errors (`fetch_failed`) are final.
- `src/server/remote-file.ts`: the URL guard and the redirects, shared with `upload_media`. This deployment's own public files are read locally. `request_media_upload` answers `blocked_url` with the `url` before it stores anything.
- `src/server/publish/tools.ts`: `list_post_targets` and `schedule_post` take `carouselId` or `mediaIds`, exactly one. `list_posts` takes `carouselId` or `brandId`.

## Automated verification

`npx vitest run src/server/publish/agent-upload.test.ts src/server/publish/tools.test.ts`: parts out of order and repeated, forged and expired URLs, wrong part sizes, a lost answer from R2, two finalizes at once, a failed container and then a retry, invalid files, another user, pruning, covers, and scheduling by `mediaIds`. For URLs: a redirect, a MOV, a file that ends exactly at a part, `in_progress`, blocked links, and each way a download fails.

`npm run verify:mcp-video` (port 3151, `VERIFY_PORT` to change; Docker must run) takes about a minute and prints `ALL PASS: 38 checks`. It needs the internet for one public video, because the URL guard allows no local host. It starts the fake Meta, TikTok and AI servers on the next four ports, so it can run beside `verify:flow`. Over JSON-RPC, with billing on:

1. It uploads a 26 MiB MP4 with the returned command and compares the stored bytes with the file.
2. It posts now to Instagram (a trial Reel with a cover from Uploads) and to Facebook, and compares the bytes that each platform received. TikTok answers `pending_review`.
3. It gives a public 14 MiB video, a dead link and a web page as `videoUrls`, compares the stored bytes with the public file, and posts it to Instagram. A localhost link is refused.
4. It schedules a post, checks that a cron sweep leaves it alone, marks it due, and checks that the next sweep publishes it once.
5. It sets `TIKTOK_DIRECT_POST_AUDITED=true` and posts to TikTok.
6. It checks another user's `not_found` and that calls past the weekly free limit are refused.

Screenshots and a recording of the calendar go to `VERIFY_MEDIA`.
