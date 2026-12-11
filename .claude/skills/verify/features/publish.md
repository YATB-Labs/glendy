---
paths:
  - 'src/server/publish/**'
  - 'src/server/signing.ts'
  - 'src/routes/_app/publish.tsx'
  - 'src/routes/api/media/**'
  - 'src/components/publish*.tsx'
  - 'src/lib/publish.ts'
  - 'src/lib/tiktok-publish.ts'
  - 'src/lib/meta-publish.ts'
  - 'src/lib/publish-rules.ts'
  - 'src/routes/api/publish-posts/**'
  - 'src/routes/api/brands/$brandId.publish-posts.ts'
run:
  - npm run verify:flow -- --features publish
---

# Publishing

On `/publish` a creator picks a connected account, uploads a video or photo, fills in the platform's settings and posts. Each Post click is a `publish_post` row (`source` carousel or upload), and each account it went to is a `publish_job` row on it that the `PUBLISH` Workflow moves through `queued → uploading → processing → published`, or to `failed` (the platform has no post) or `unconfirmed` (it may have one).

## Sub-features

- Operations in `src/server/publish/`: `media.ts` (`startUpload`, `uploadPart`, `completeUpload`, `signedMediaUrl`, `serveSignedMedia`), `posts.ts` (`createPost`, `retryPostAccount`, `listPosts`, `getPost`), `jobs.ts` (`listPublishTargets`, `checkAccount`, `getPublishJob`, `listPublishJobs`), `from-export.ts` (`mediaFromExport`), `carousel-post.ts` (`postCarousel`, `startPreparedJobs`), and the Workflow in `workflow.ts`. `functions.ts` holds the server functions the page calls. Each platform's `Publisher` is in the `PUBLISHERS` registry in `publishers.ts`; `platforms.ts` holds the types.
- Uploads are R2 multipart uploads through the Worker, 25 MiB per part, at `PUT /api/media/{id}/parts/{n}`. Images are redrawn as JPEG (at most 1440 px wide) in the browser before upload, because Instagram takes only JPEG.
- `GET /api/media/{id}/file?expires&sig` serves a ready file for an hour, with Range support. The HMAC key is derived from `TOKEN_ENCRYPTION_KEY`. Anything wrong is a bare 404. Without `sig`, the same route serves the file to its signed-in owner (`serveOwnedMedia`, for the calendar), `?download=1` as an attachment.
- `createPost` takes a client-chosen `postId` and one client-chosen `jobId` per account, so a doubled submit returns the same post and jobs and posts once; a new `jobId` adds that account to the same post. It takes `mediaIds`, 1 to 35 distinct files in order, saved in `publish_job_media` for each job, the shared caption, and per account an optional caption of its own and the settings. Each account is checked with `checkAccount`, whose media and caption rules are one table, `whatAccountGets` in `src/lib/publish-rules.ts` (format per platform for the set of files, or a reason: `too_many_files`, `unsupported_media`, `bad_aspect_ratio`, `caption_too_long`...); the Share sheet's chips (`postable`) read the same table. Results are per account, in order. `/publish`'s `publishPost` server function calls it with one account.
- `retryPostAccount` (Try again, server function `retryPost`) makes one new job on the post for an account whose newest job `failed`, with that job's files, caption and settings (`not_failed` otherwise). A carousel job that failed before it had its slides waits on the export again, drawn anew if it failed.
- `listPosts` (newest first, keyset `cursor` `<ms>.<id>`, filters `from`/`to`, `accounts`, `statuses`, `sources`) and `getPost` (with its files in order and each account's caption and settings) read posts. Each account shows its newest job (by rowid); the post's status rolls those up: `posting`, `published`, `partial`, `unconfirmed`, `failed`. GET routes for headless clients: `/api/brands/{brandId}/publish-posts` (repeat `account`, `status`, `source`) and `/api/publish-posts/{postId}`. Migration 0056 made one post of the jobs of each carousel export and one of every other job.
- `mediaFromExport` copies chosen slides of a ready carousel export into `media` (JPEG, id `<exportId>-<ordinal>`, `exportMediaId`), idempotently, so a finished carousel posts through the same jobs. `JobView` reports `postId`, `carouselExportId` and `carouselId` (null for uploaded files), and `listPublishJobs` takes an optional `carouselId`.
- `getShareTargets` is the GET adapter over `listPublishTargets` for the carousel editor's Share sheet, whose Post tab (`src/components/carousel-editor/share-post.tsx`, `postable` in `src/lib/share-post.ts`) posts a carousel with one `publishCarousel` call (`postCarousel`, with a client-chosen `postId`) and follows each job with `useJobs`; Try again calls `retryPost`, or `publishCarousel` again for an account that got no job. `postCarousel` checks every account against the slides as the export will draw them, starts or reuses the export, and saves a `carousel` post with one `preparing` job per account (`slide_ordinals`, no files yet); `startPreparedJobs`, run by `postCarousel` and by the `EXPORT` Workflow's last step on every ending, copies the slides with `mediaFromExport`, checks again with the real files, moves each job to `queued` and starts its Workflow, or fails them all as `render_failed` when the export failed. Opening Share again follows this carousel's posts still going, read with `getPublishJobs`. Its journey is under "Share: Post to connected accounts" in `features/carousels.md`. Recent posts shows a post of more than one file as "Carousel · N slides" (`RecentJob`).

- TikTok (`src/server/publish/tiktok.ts`, form in `src/components/publish-tiktok.tsx`, rules in `src/lib/tiktok-publish.ts` and `src/lib/publish-rules.ts`): `creator_info/query` when the account is picked, when the job is made and before posting; a video by Direct Post `video/init` with `FILE_UPLOAD`, 10 MB chunks read from R2; photos (1 to 35, up to 1080p, as `photo_too_large` says) by `content/init` with `media_type: PHOTO` and `PULL_FROM_URL` from signed media URLs, run once because that call starts the post; then `status/fetch` polling. The settings are a video variant (`kind: 'video'`, Duet and Stitch) or a photo variant (`kind: 'image'`, `autoAddMusic`, no Duet or Stitch), and must match the files. Photo URLs must sit under a domain verified for the TikTok app (`glendy.ai`, so `BETTER_AUTH_URL` must be under it for a real post), else `url_ownership_unverified`. `TIKTOK_PUBLISH_ENABLED=true` adds `video.publish` to the connect. The audit rules and the demo script are in `docs/app-review/tiktok.md`.

- Instagram and Facebook Pages (`src/server/publish/meta.ts`, form in `src/components/publish-meta.tsx`, limits in `src/lib/publish-rules.ts`): an Instagram container from the signed URL, polled to `FINISHED`, then `media_publish` once and the permalink (a carousel is one child container per file, each polled, then a `CAROUSEL` container over them, polled, then the same publish); a Page photo (`/photos`, done at once), a Page multi-photo post (each photo uploaded with `published=false` in its own retried step, then one `/feed` post with `attached_media` in order, run once) or a single Page video as a Reel (`POST /{page}/video_reels` `upload_phase=start` and the rupload `upload_url` with `Authorization: OAuth` and `file_url` headers, both retried, then `upload_phase=finish` once, polled until the publishing phase completes, then `permalink_url` read in a retried step whose failure leaves the job published without a link; a Reel runs 3 to 90 seconds, in `src/lib/publish-rules.ts`). Permissions and screencasts: `docs/app-review/meta.md`.

## How to get to it (user POV)

Finish onboarding, then open `/publish` by its URL (the sidebar no longer links it), or a post's Reply to comments link from Recent posts there.

## Driving it with verify:flow

Look for the `✓` lines under "Publishing: uploading media". The harness records a 4-second H.264 MP4 and draws a PNG in the page, so the repo holds no media fixtures. It checks the `media` row, the bytes in local R2, and the PNG-to-JPEG conversion. The signed route's 404 for a bad signature and the part route's 403 (cross-site) and 401 (no session) print at the end of "Publishing to Instagram and a Facebook Page".

Under "Publishing to TikTok", the harness checks every Direct Post rule on the form, posts with Everyone, Comment on and Your brand, and compares what the fake TikTok received (`FAKE_TIKTOK_POSTS`): the post_info flags, the bytes, the content type, and two status checks before `PUBLISH_COMPLETE`. The job of that uploaded video has no `carousel_export_id`. `@dana.cooks` connects with `video.publish` unticked, so it shows as blocked with Allow posting. The fake's post id has 19 digits, which proves it survives `JSON.parse`.

Under "Publishing to Instagram and a Facebook Page", the harness posts the video as a Reel and the photo to `@dana.studio`, then the photo and the video to Dana's Bakery, the video as a Reel (the fake's `video_reels` start, its upload endpoint, which checks both headers and fetches `file_url`, then finish; kind `page_reel`, permalink `/reel/{id}/`). A 91-second video made with the local `ffmpeg` then shows the too-long alert in the Facebook settings and keeps Post disabled (screenshot `facebook-reel-too-long`). With the photo picked, it also selects `@dana.kim` and checks that the TikTok form shows a photo post's settings (Comment, no Duet or Stitch) and keeps Post disabled until a privacy level is picked. The fake Meta fetches each file from the signed URL it was given, so the checks compare its bytes (`FAKE_META_POSTS`) with what was uploaded. They also check each job's permalink, and that "Recent posts" shows all five jobs as posted. Under "Posting a carousel to Instagram", the harness uploads two more photos, then calls `publishPost` (`createPost`) from the page as a headless client would: a photo and a video to Dana's Bakery are refused as `unsupported_media` with no post or job made (a Facebook post of more than one file takes photos only), and the same three, out of upload order, post to `@dana.studio` as one carousel. It checks `publish_job_media` in D1, the job's permalink, that the fake saw each slide fetched from its signed URL in order (`FAKE_META_POSTS` `items`), and that posting the same post again makes no second carousel. It then reads the post back over `GET /api/publish-posts/{postId}` (published, Instagram `carousel`, the three photos in order) and finds it in `GET /api/brands/{brandId}/publish-posts?source=upload&status=published`; with `VERIFY_SHOTS` set, both answers are saved as `publish-post.json` and `publish-posts.json`. The fake keeps a Page photo sent with `published=false` off the Page, and its `/feed` takes `attached_media` only of this Page's unpublished photos, each once, recording a `page_photos` post with its `items` in order. `POST /__fake/instagram/fail-carousel` makes the fake refuse the next carousel container (used by the Share journey's failed post). `--features publish` also runs "Auto replies: allow replies on an Instagram account" and "Auto replies: Reply to comments from a published Instagram post", which starts a reply rule from one of these posts.

## Driving it against real TikTok (manual, needs the human)

Follow `features/tiktok.md` for the tunnel and a sandbox tester. Also add the Content Posting API with Direct Post and `video.publish` to Glendy Dev, set `TIKTOK_PUBLISH_ENABLED=true`, and reconnect the account. Set the TikTok account to private: an unaudited client gets `unaudited_client_can_only_post_to_private_accounts` otherwise, and it may post only as "Only me".

## Driving it against real Meta (manual, needs the human)

Follow `features/meta.md` to connect through the tunnel. Meta fetches the file from `BETTER_AUTH_URL`, so that must be `https://dev.glendy.ai` and the tunnel must be up while a post runs. Use a JPEG or PNG between 4:5 and 1.91:1 and a real MP4. The MP4 that verify:flow records is fragmented, and Instagram may refuse it.

## Inspecting state

```sh
npx wrangler d1 execute DB --local --json --command "select id, kind, status, size_bytes, duration_ms from media order by created_at desc limit 5"
npx wrangler d1 execute DB --local --json --command "select id, platform, status, remote_id, permalink, error_code, platform_error from publish_job order by created_at desc limit 5"
```

A job's Workflow instance has the job's id: `GET http://localhost:3000/cdn-cgi/local/explorer/api/workflows/glendy-publish/instances/<job id>` shows each step.

## Gotchas

- Chrome can't decode `FAKE_COVER`, the 1×1 PNG the fake servers serve, so the upload check draws its own PNG.
- Browsers won't let page scripts set `sec-fetch-site`, so the cross-site check sends it from Node.
- verify:flow and the fakes use fixed ports (3100 to 3102 here). Another checkout running verify:flow at the same time makes the fakes fail with `EADDRINUSE`. Wait for it to finish; never kill it.
- The TikTok form reports its settings to the page after it renders, so a check on the Post button right after a click waits a moment.
