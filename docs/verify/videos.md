# Video projects

`npm run verify:videos [-- <out-dir>]` starts its own `vite dev` on port 3189 (`VERIFY_PORT`) on a fresh local state with the fake `.dev.vars`, first with `VIDEO_EDITING_ENABLED=true` and then without it. It needs installed Chrome and ffmpeg, which makes the test footage. With an out dir it saves screenshots and a recording as mp4 and GIF.

## Sub-features

- Operations in `src/server/videos/videos.ts` (`createVideo`, `updateVideo`, `listVideos`, `getVideo`, `listVideoAssets`, `listVideoDrafts`) and `files.ts` (`createDraft`, `startAssetUpload`, `startDraftUpload`, `uploadVideoPart`, `completeAssetUpload`, `completeDraftUpload`, `saveDraftPoster`, `getVideoFileUrl`, `deleteAsset`). And in `comments.ts` (`listVideoComments`, `createVideoComment`, `createVideoCommentReply`, `setVideoCommentResolved`, `deleteVideoComment`). Each checks the flag and the owner, and answers `not_found` for either.
- A review comment is on one draft, at a moment (`time_ms`) or on the whole video, with one level of replies. Resolving is on the thread. A comment an AI app wrote keeps the app's name (`agent`). An open page doesn't show another client's comment until it reloads.
- Files are served at `/api/video-files/<asset|draft>/<id>`, with Range, to the owner's session or a signed URL. A draft's poster is at `…/poster`, under the same signature.
- MCP tools (`VIDEO_TOOLS` in `src/server/mcp/tools.ts`) over the same operations: `create_video`, `update_video`, `list_videos`, `get_video`, `list_video_assets`, `list_video_drafts`, `request_video_asset_upload`, `request_video_draft_upload`, `request_video_file_upload`, `finalize_video_upload`, `get_video_file_url`, `delete_video_asset`, `list_video_comments`, `create_video_comment`, `create_video_comment_reply`, `set_video_comment_resolved`, `delete_video_comment`. They are listed and callable only for a user with the flag; for anyone else a call answers `Unknown tool` before metering.
- An agent's upload (`agent-upload.ts`) sends its parts to a signed URL that works for 6 hours. The server keeps the parts' etags beside the file, under `<object key>.parts/`, and `request_video_file_upload` signs a new URL with only the missing parts, so an upload can stop and go on. R2 drops an unfinished upload after 7 days: the next part answers 410 `upload_expired`, and the file starts over. Finalizing joins the parts, then reads a draft's length, size and poster with the ffmpeg container, where the browser does that for the web app. A draft that ffmpeg can't read is `invalid_video` and takes another file in its place, and one sent while the container is down is `processing_failed` until it is finalized again. Another file always gets a new object key, because the container keeps its copy of a video by key. A draft over 1 GiB isn't read and has no poster. Assets are never read, so that a batch of footage doesn't take every container; the agent gives their length.
- An agent's draft is a version from the start, before its file is here: it can be commented on, and the page says that it isn't uploaded yet. A draft from the browser gets its number when its upload completes, so an abandoned one leaves no gap.
- The cron removes uploads left unfinished for 7 days (`pruneVideoFiles`), but never a version.

## What it checks

- The empty page, New video, and the new project's empty sections.
- Four files at once: each kind, the bytes in local R2, and a file of two parts joined whole.
- The inline preview of a video, a picture and audio. Download gives back the original bytes. Delete asks first, then removes the row and the object.
- Two drafts: v1, then v2 on top and in the player. Switching to v1 shows its note and survives a reload. A seek is answered with 206.
- Review comments: writing one pauses the player, it is saved at that moment, and its time moves the player back there. One whose answer was lost posts once. Reply, Resolve, Reopen and Delete, with the open count on the version.
- A draft sent with no connection fails on the page, with the version before it still in the player.
- A part is sent three times before a draft counts as failed, which keeps the file and its note for Try again. When only the answer to the completion was lost, Try again makes no second version, also after leaving the page and coming back.
- The list's badge, count and poster.
- With the flag off, for the same user and the same rows: no sidebar entry, 404 on both pages and all file routes, and a direct server function call refused.

`npm run verify:mcp-video-projects` (port 3190, needs Docker and ffmpeg) does it as an agent over JSON-RPC, with billing on and the flag decided by the user's verified email in a local PostHog `/flags` stand-in:

- The user without the flag has none of the tools, and calling one is `Unknown tool`, not metered.
- The returned `uploadCommand` sends an asset, a 26 MiB draft in two parts and a vertical draft. They are stored byte for byte, as v1 and v2, with what the real container read. The first upload stops after one part and goes on with the other. A forged URL, a missing part, an early finalize and a PDF named `.mp4` are refused, and the right file then takes the PDF's place.
- The agent reads the creator's comment, adds one of its own, replies and resolves. A moment after the end is `past_end`.
- The file and poster URLs work without a session, and not without their signature.
- The creator's own page plays the agent's v2 and shows its comment and reply, and the list shows its poster.
- The agent and the creator comment on v3 while its file is still on the computer. The page has no player then, and plays v3 once the file arrives.
- Delete removes the object, archive hides the video, and a refused call isn't metered.

The rest, such as another user's access, signed URLs, simultaneous drafts and retried completions, is in `src/server/videos/videos.test.ts`.
