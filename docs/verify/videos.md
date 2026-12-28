# Video projects

`npm run verify:videos [-- <out-dir>]` starts its own `vite dev` on port 3189 (`VERIFY_PORT`) on a fresh local state with the fake `.dev.vars`, first with `VIDEO_EDITING_ENABLED=true` and then without it. It needs installed Chrome and ffmpeg, which makes the test footage. With an out dir it saves screenshots and a recording as mp4 and GIF.

## Sub-features

- Operations in `src/server/videos/videos.ts` (`createVideo`, `updateVideo`, `listVideos`, `getVideo`, `listVideoAssets`, `listVideoDrafts`) and `files.ts` (`startAssetUpload`, `startDraftUpload`, `uploadVideoPart`, `completeAssetUpload`, `completeDraftUpload`, `saveDraftPoster`, `getVideoFileUrl`, `deleteAsset`). Each checks the flag and the owner, and answers `not_found` for either.
- Files are served at `/api/video-files/<asset|draft>/<id>`, with Range, to the owner's session or a signed URL.
- A draft gets its version number when its upload completes, so an abandoned one leaves no gap.
- The cron removes uploads left unfinished for 7 days (`pruneVideoFiles`).

## What it checks

- The empty page, New video, and the new project's empty sections.
- Four files at once: each kind, the bytes in local R2, and a file of two parts joined whole.
- The inline preview of a video, a picture and audio. Download gives back the original bytes. Delete asks first, then removes the row and the object.
- Two drafts: v1, then v2 on top and in the player. Switching to v1 shows its note and survives a reload. A seek is answered with 206.
- A draft sent with no connection fails on the page, with the version before it still in the player.
- A part is sent three times before a draft counts as failed, which keeps the file and its note for Try again. When only the answer to the completion was lost, Try again makes no second version, also after leaving the page and coming back.
- The list's badge, count and poster.
- With the flag off, for the same user and the same rows: no sidebar entry, 404 on both pages and all file routes, and a direct server function call refused.

The rest, such as another user's access, signed URLs, simultaneous drafts and retried completions, is in `src/server/videos/videos.test.ts`.
