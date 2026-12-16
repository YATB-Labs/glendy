---
paths:
  - 'src/server/publish/**'
  - 'src/server/social/tiktok.ts'
  - 'scripts/fake-tiktok.ts'
  - 'scripts/verify-share-post.ts'
  - 'src/server/signing.ts'
  - 'src/routes/_app/publish.tsx'
  - 'src/components/composer/**'
  - 'scripts/verify-composer.ts'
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

From the content calendar's **+ New post** (also a day's **+** and a post's **Post again**) a creator drops photos and videos into the composer, sees what each connected account gets, edits the caption for all or per account, fills in TikTok's settings and posts. `/publish` redirects to `/calendar`. Each Post click is a `publish_post` row (`source` carousel or upload), and each account it went to is a `publish_job` row on it that the `PUBLISH` Workflow moves through `queued → uploading → processing → published`, or to `failed` (the platform has no post) or `unconfirmed` (it may have one).

## Sub-features

- Operations in `src/server/publish/`: `media.ts` (`startUpload`, `uploadPart`, `completeUpload`, `signedMediaUrl`, `serveSignedMedia`), `posts.ts` (`createPost`, `retryPostAccount`, `listPosts`, `getPost`), `jobs.ts` (`listPublishTargets`, `checkAccount`, `getPublishJob`, `listPublishJobs`), `from-export.ts` (`mediaFromExport`), `carousel-post.ts` (`postCarousel`, `startPreparedJobs`), and the Workflow in `workflow.ts`. `functions.ts` holds the server functions the page calls. Each platform's `Publisher` is in the `PUBLISHERS` registry in `publishers.ts`; `platforms.ts` holds the types.
- Uploads are R2 multipart uploads through the Worker, 25 MiB per part, at `PUT /api/media/{id}/parts/{n}`. Images are redrawn as JPEG (at most 1080 px wide, TikTok's photo limit) in the browser before upload, because Instagram takes only JPEG. The composer uploads three files at a time and aborts a file removed mid-upload. A video's poster frame is drawn in the browser and stored with `PUT /api/media/{id}/poster` (`savePoster`, a JPEG of at most 1 MB at `<media key>.poster.jpg` in R2, no D1 row); `GET` serves it to the owner for the calendar's thumbnails, a 404 when there is none.
- `GET /api/media/{id}/file?expires&sig` serves a ready file for an hour, with Range support. The HMAC key is derived from `TOKEN_ENCRYPTION_KEY`. Anything wrong is a bare 404. Without `sig`, the same route serves the file to its signed-in owner (`serveOwnedMedia`, for the calendar), `?download=1` as an attachment.
- `createPost` takes a client-chosen `postId` and one client-chosen `jobId` per account, so a doubled submit returns the same post and jobs and posts once; a new `jobId` adds that account to the same post. It takes `mediaIds`, 1 to 35 distinct files in order, saved in `publish_job_media` for each job, the shared caption, and per account an optional caption of its own and the settings. Each account is checked with `checkAccount`, whose media and caption rules are one table, `whatAccountGets` in `src/lib/publish-rules.ts` (format per platform for the set of files, or a reason: `too_many_files`, `unsupported_media`, `bad_aspect_ratio`, `caption_too_long`...); the composer and the Share sheet derive each chip from the same table (`choicesFor` in `src/components/composer/composer-state.ts`). Results are per account, in order, and `first` says whether this is the brand's first post ever (the composer's confetti). The composer's `publishPost` server function calls it with every picked account.
- `retryPostAccount` (Try again, server function `retryPost`) makes one new job on the post for an account whose newest job `failed`, with that job's files, caption and settings (`not_failed` otherwise). A carousel job that failed before it had its slides waits on the export again, drawn anew if it failed.
- `listPosts` (newest first, keyset `cursor` `<ms>.<id>`, filters `from`/`to`, `accounts`, `statuses`, `sources`) and `getPost` (with its files in order and each account's caption and settings) read posts. Each account shows its newest job (by rowid); the post's status rolls those up: `scheduled`, `posting`, `published`, `partial`, `unconfirmed`, `failed`. Posts sort and page by `coalesce(scheduled_at, created_at)`. GET routes for headless clients: `/api/brands/{brandId}/publish-posts` (repeat `account`, `status`, `source`) and `/api/publish-posts/{postId}`. Migration 0056 made one post of the jobs of each carousel export and one of every other job.
- `mediaFromExport` copies chosen slides of a ready carousel export into `media` (JPEG, id `<exportId>-<ordinal>`, `exportMediaId`), idempotently, so a finished carousel posts through the same jobs. `JobView` reports `postId`, `carouselExportId` and `carouselId` (null for uploaded files), and `listPublishJobs` takes an optional `carouselId`.
- `getShareTargets` is the GET adapter over `listPublishTargets` for the carousel editor's Share sheet, whose Post tab (the composer's `PostForm` and `PostProgress`, glued in `src/components/carousel-editor/share-post.tsx`) posts a carousel with one `publishCarousel` call (`postCarousel`, with a client-chosen `postId`) and follows each job with `useJobs`; Try again calls `retryPost`, or `publishCarousel` again for an account that got no job. `postCarousel` takes an optional caption per target, like `createPost`, and checks every account against the slides as the export will draw them, starts or reuses the export, and saves a `carousel` post with one `preparing` job per account (`slide_ordinals`, no files yet); `startPreparedJobs`, run by `postCarousel` and by the `EXPORT` Workflow's last step on every ending, copies the slides with `mediaFromExport`, checks again with the real files, moves each job to `queued` and starts its Workflow, or fails them all as `render_failed` when the export failed. Opening Share again follows this carousel's posts still going, read with `getPublishJobs`. Its journey is under "Share: Post to connected accounts" in `features/carousels.md`.

- Scheduling (`schedule.ts`): `createPost` and `postCarousel` take an optional `scheduledAt` (future, at most a year ahead, else `invalid_schedule`) saved on `publish_post.scheduled_at`; its jobs wait in `scheduled` (a carousel's go `preparing` → `scheduled` once the export is ready). `reschedulePost`, `postScheduledNow` and `cancelScheduledPost` (server functions `rescheduleScheduledPost`, `publishScheduledNow`, `cancelScheduledPostFn`) each change the post in one conditional write that fails with `already_started` once any job has moved on; cancel deletes the post and its jobs. The Worker's `scheduled` handler (every five minutes, `src/server.ts`) runs `dispatchDuePosts`, which flips due `scheduled` jobs to `queued` in one update and starts their Workflows, so overlapping sweeps post once. The composer and the Share sheet's Post tab have a Post now | Schedule toggle with a local `datetime-local` field; a scheduled post's sheet on `/calendar` has Save time, Post now and Cancel post.

- TikTok queries creator info when the settings mount, at job creation and before publishing. Both video (`video/init`) and photos (`content/init`, 1–35 images) use signed `PULL_FROM_URL` links. Each init runs once, followed by status polling. The fake fetches the actual bytes. Check the optional 90-unit photo title separately from the caption. No Duet or Stitch on photos. Verify that paid partnerships require Everyone or Friends, and the declaration stays visible on All. See [the audit checklist](../../../../docs/app-review/tiktok.md).

- Instagram and Facebook Pages (`src/server/publish/meta.ts`, limits in `src/lib/publish-rules.ts`): an Instagram container from the signed URL, polled to `FINISHED`, then `media_publish` once and the permalink (a carousel is one child container per file, each polled, then a `CAROUSEL` container over them, polled, then the same publish); a Page photo (`/photos`, done at once), a Page multi-photo post (each photo uploaded with `published=false` in its own retried step, then one `/feed` post with `attached_media` in order, run once) or a single Page video as a Reel (`POST /{page}/video_reels` `upload_phase=start` and the rupload `upload_url` with `Authorization: OAuth` and `file_url` headers, both retried, then `upload_phase=finish` once, polled until the publishing phase completes, then a cover's JPEG sent as `source` to `POST /{video-id}/thumbnails` in its own step that logs a refusal and never fails the job (`reel:thumbnail`), then `permalink_url` read in a retried step whose failure leaves the job published without a link; a Reel runs 3 to 90 seconds, in `src/lib/publish-rules.ts`). Permissions and screencasts: `docs/app-review/meta.md`.

- Reel options (single video only, `src/lib/meta-publish.ts`): a cover, `{ kind: 'frame', ms }` or `{ kind: 'image', mediaId }`, and Instagram's trial, `{ shareIfGood }`. Instagram's REELS container gets `thumb_offset` or `cover_url` (a signed URL), and `trial_params` (`SS_PERFORMANCE` or `MANUAL`) with no `share_to_feed`; Facebook takes only an image cover; TikTok only a frame, as `post_info.video_cover_timestamp_ms`. `checkAccount` refuses them as `invalid_settings` unless the post is one video, the frame is inside it, and an image is a ready JPEG of the same brand within 8 MB (Instagram) or 10 MB (Facebook).

## The composer

`ComposerDialog` (`src/components/composer/composer-dialog.tsx`) is a Dialog, a bottom sheet on phones. Its state is one reducer, `composerReducer` in `composer-state.ts` (unit-tested in `composer-state.test.ts`): the files in order with their upload state and crops, the shape (4:5 or 1:1, for a carousel of photos), the accounts turned off, the open tab, the shared caption and cover and each account's own caption, cover, trial and TikTok settings. A single video's cover row opens the cover step (`cover-step.tsx`): the carousel editor's `Scrubber` and `PreviewBar` over frames the browser cuts from the video, or an uploaded photo; TikTok's tab has frames only, and a shared photo leaves TikTok on its frame. The composer stays mounted, hidden, under the step so TikTok's forms keep their choices. At Post a Facebook frame cover is cut to a JPEG (`frameJpeg`) and uploaded as `cover-<ms>.jpg`. What each account gets is derived every render (`choicesFor`), never stored: an account the files don't fit greys out with a reason and keeps its pick, so removing the video picks it again. At Post, each photo of a carousel is center-cropped in a canvas to 1080×1350 or 1080×1080 (`cropTo`, cached per file and shape) and uploaded as `<name>-4x5.jpg` or `-1x1.jpg`; videos are not cropped. A sync guard stops a double submit, and the post and job ids are made once per set of choices. Then one row per account follows its job (`PostProgress`), with View post ↗, Reply to comments for an Instagram post with replies on, Try again, and "See it in your calendar".

## How to get to it (user POV)

Finish onboarding, open the Content calendar and click **+ New post**.

## Driving it with verify:flow

Look for the `✓` lines under "Publishing: the composer". `scripts/verify-composer.ts` drives it. The harness records a 4-second H.264 MP4 and draws a PNG in the page, so the repo holds no media fixtures. It checks that `/publish` redirects, then drops a PNG and the MP4 at once: the `media` rows (the PNG redrawn as JPEG), the video bytes in local R2 and its JPEG poster beside them. With a photo and a video, `@dana.studio` gets a carousel while the Page ("photos only") and `@dana.kim` ("one video only") grey out with their reason lines; removing the video brings both back, picked. With the video alone, Instagram and the Page get a Reel and TikTok a video, and All's amber pill opens `@dana.kim`'s tab, where the harness checks every Direct Post rule on the TikTok form and picks Everyone, Comment on and Your brand. All's cover gets a frame at 0:01 by keyboard on the scrubber (the filmstrip cut from the file), `@dana.kim`'s tab picks its own frame at 0:02 (no Upload there) and keeps its TikTok settings, and `@dana.studio` gets its own caption, an uploaded photo cover and a trial reel with "Share with followers if it does well" off ("2 customized" on All; All's Upload lists who keeps their own cover). The checks read each job's settings in D1, `video_cover_timestamp_ms: 2000` at TikTok, Instagram's `cover_url` bytes, `MANUAL` trial and no `share_to_feed`, and the Page Reel's `/thumbnails` JPEG equal to the frame cut in the browser. Post shows "Your first post is live" with a row per account, and the checks compare each job's caption in D1 (the override on Instagram only), what the fake TikTok received (`FAKE_TIKTOK_POSTS`: post_info, bytes, content type) and the fake Meta's Reels (`FAKE_META_POSTS`). "See it in your calendar" closes the dialog on today, whose thumbnail is the video's poster. Three photos are then reordered by keyboard and by a mouse drag, switched to 1:1 and posted to Instagram and the Page: each job's files are `c-1x1.jpg`, `b-1x1.jpg`, `a-1x1.jpg` at 1080×1080, and the fakes saw one carousel and one multi-photo post. A 91-second video made with the local `ffmpeg` greys out the Page (a Reel runs 3 to 90 seconds). With `VERIFY_SHOTS` it saves `composer-*` at 1280 and 390; with `VERIFY_RECORD=<dir>` it films the journey to `composer.mp4` and `composer.gif`, and a reel's cover and trial to `reel-cover.mp4` and `reel-cover.gif`. `POST /__fake/facebook/fail-thumbnail` makes the fake refuse the next thumbnail (unit-tested in `src/server/social/meta.test.ts`; the job still ends published, `publish.test.ts`).

Under "Posting a carousel to Instagram", the harness calls `publishPost` (`createPost`) from the page as a headless client would, with the brand's three newest photos out of upload order: a photo and a video to Dana's Bakery are refused as `unsupported_media` with no post or job made, and the three post to `@dana.studio` as one carousel. It checks `publish_job_media` in D1, the job's permalink, that the fake saw each slide fetched from its signed URL in order, and that posting the same post again makes no second carousel. It then reads the post back over `GET /api/publish-posts/{postId}` and finds it in `GET /api/brands/{brandId}/publish-posts?source=upload&status=published`; with `VERIFY_SHOTS` set, both answers are saved as `publish-post.json` and `publish-posts.json`. The signed route's 404 for a bad signature and the part route's 403 (cross-site) and 401 (no session) print at its end. `POST /__fake/instagram/fail-carousel` makes the fake refuse the next carousel container. `--features publish` also runs "Auto replies: allow replies on an Instagram account" and "Auto replies: Reply to comments from a published Instagram post", which posts a photo to `@dana.studio` from the composer and follows its row's Reply to comments.

## Driving it against real TikTok (manual, needs the human)

Set `TIKTOK_DIRECT_POST_AUDITED=false` and verify the signed media host on the active client. Follow `features/tiktok.md` for the tunnel and a sandbox tester. Also add the Content Posting API with Direct Post and `video.publish` to Glendy Dev, set `TIKTOK_PUBLISH_ENABLED=true`, and reconnect the account. Set the TikTok account to private: an unaudited client gets `unaudited_client_can_only_post_to_private_accounts` otherwise, and it may post only as "Only me".

## Driving it against real Meta (manual, needs the human)

Follow `features/meta.md` to connect through the tunnel. Meta fetches the file from `BETTER_AUTH_URL`, so that must be `https://dev.glendy.ai` and the tunnel must be up while a post runs. Use a JPEG or PNG between 4:5 and 1.91:1 and a real MP4. The MP4 that verify:flow records is fragmented, and Instagram may refuse it.

## Driving scheduling by hand

No verify:flow block covers it yet. Schedule a post from the composer, then make it due and fire the cron handler as Cloudflare would:

```sh
npx wrangler d1 execute DB --local --command "update publish_post set scheduled_at = $(( $(date +%s) * 1000 - 60000 )) where id = '<post id>'"
curl -s "http://localhost:3000/cdn-cgi/handler/scheduled?cron=*%2F5+*+*+*+*"   # prints ok; the job moves scheduled → queued → published
```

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
- A TikTok form is mounted only in its account's tab, hidden on the others, so a check on it opens that tab first.
