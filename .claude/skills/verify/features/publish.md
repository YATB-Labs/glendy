# Publishing

On `/publish` a creator picks a connected account, uploads a video or photo, fills in the platform's settings and posts. Each post is a `publish_job` row that the `PUBLISH` Workflow moves through `queued → uploading → processing → published`, or to `failed` (the platform has no post) or `unconfirmed` (it may have one).

## Sub-features

- Operations in `src/server/publish/`: `media.ts` (`startUpload`, `uploadPart`, `completeUpload`, `signedMediaUrl`, `serveSignedMedia`), `jobs.ts` (`listPublishTargets`, `createPublishJob`, `getPublishJob`, `listPublishJobs`), and the Workflow in `workflow.ts`. `functions.ts` holds the server functions the page calls. Each platform registers a `Publisher` in `platforms.ts`.
- Uploads are R2 multipart uploads through the Worker, 25 MiB per part, at `PUT /api/media/{id}/parts/{n}`. Images are redrawn as JPEG (at most 1440 px wide) in the browser before upload, because Instagram takes only JPEG.
- `GET /api/media/{id}/file?expires&sig` serves a ready file for an hour, with Range support. The HMAC key is derived from `TOKEN_ENCRYPTION_KEY`. Anything wrong is a bare 404.
- `createPublishJob` takes a client-chosen `jobId` and starts the Workflow under that id, so a doubled submit returns the same job and posts once.

- TikTok (`src/server/publish/tiktok.ts`, form in `src/components/publish-tiktok.tsx`, rules in `src/lib/tiktok-publish.ts`): `creator_info/query` when the account is picked, when the job is made and before upload; Direct Post `video/init` with `FILE_UPLOAD`; 10 MB chunks read from R2; `status/fetch` polling. `TIKTOK_PUBLISH_ENABLED=true` adds `video.publish` to the connect. The audit rules and the demo script are in `docs/app-review/tiktok.md`.

## How to get to it (user POV)

Finish onboarding, then choose Publish in the sidebar.

## Driving it with verify:flow

Look for the `✓` lines under "Publishing: uploading media". The harness records a 4-second H.264 MP4 and draws a PNG in the page, so the repo holds no media fixtures. It checks the `media` row, the bytes in local R2, the PNG-to-JPEG conversion, the signed route's 404 for a bad signature, and the part route's 403 (cross-site) and 401 (no session).

Under "Publishing to TikTok", the harness checks every Direct Post rule on the form, posts with Everyone, Comment on and Your brand, and compares what the fake TikTok received (`FAKE_TIKTOK_POSTS`): the post_info flags, the bytes, the content type, and two status checks before `PUBLISH_COMPLETE`. `@dana.cooks` connects with `video.publish` unticked, so it shows as blocked. The fake's post id has 19 digits, which proves it survives `JSON.parse`.

## Driving it against real TikTok (manual, needs the human)

Follow `features/tiktok.md` for the tunnel and a sandbox tester. Also add the Content Posting API with Direct Post and `video.publish` to Glendy Dev, set `TIKTOK_PUBLISH_ENABLED=true`, and reconnect the account. Set the TikTok account to private: an unaudited client gets `unaudited_client_can_only_post_to_private_accounts` otherwise, and it may post only as "Only me".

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
