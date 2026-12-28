# Video projects

`npm run verify:videos [-- <out-dir>]` starts its own `vite dev` on port 3189 (`VERIFY_PORT`) on a fresh local state with the fake `.dev.vars`, first with `VIDEO_EDITING_ENABLED=true` and then without it. It needs installed Chrome and ffmpeg, which makes the test footage. With an out dir it saves screenshots and a recording as mp4 and GIF.

## Sub-features

- Operations in `src/server/videos/videos.ts` (`createVideo`, `updateVideo`, `listVideos`, `getVideo`, `listVideoAssets`, `listVideoDrafts`) and `files.ts` (`createDraft`, `startAssetUpload`, `startDraftUpload`, `uploadVideoPart`, `completeAssetUpload`, `completeDraftUpload`, `saveDraftPoster`, `getVideoFileUrl`, `deleteAsset`). And in `comments.ts` (`listVideoComments`, `createVideoComment`, `createVideoCommentReply`, `setVideoCommentResolved`, `deleteVideoComment`). Each checks the flag and the owner, and answers `not_found` for either.
- A review comment is on one draft, at a moment (`time_ms`) or on the whole video, with one level of replies. Resolving is on the thread. A comment an AI app wrote keeps the app's name (`agent`). A reply can name the moment where its change shows (`moment_draft_id` and `time_ms`), in any version of the same video. An open page at `/videos` doesn't show another client's comment until it reloads. The review page does.
- Files attached to a comment or a reply are assets with a `comment_id`: any type, any number, uploaded and served like the others. They come with the comments and not with the project's files, and deleting the comment deletes them. Only an agent can attach them so far (`request_video_asset_upload` with `commentId`).
- The Comments tab shows a version's own comments, then those still open on earlier versions, so that a comment and its proof stay in view beside the new cut. **Address with AI** counts the open comments an agent hasn't answered, on every version, and gives the prompt for it (`videoCommentsPrompt` in `src/lib/agent-handoff.ts`), on the review page too.
- Files are served at `/api/video-files/<asset|draft>/<id>`, with Range, to the owner's session or a signed URL. A draft's poster is at `…/poster`, under the same signature.
- MCP tools (`VIDEO_TOOLS` in `src/server/mcp/tools.ts`) over the same operations: `create_video`, `update_video`, `list_videos`, `get_video`, `list_video_assets`, `list_video_drafts`, `request_video_asset_upload`, `request_video_draft_upload`, `request_video_file_upload`, `finalize_video_upload`, `get_video_file_url`, `request_video_review`, `delete_video_asset`, `list_video_comments`, `create_video_comment`, `create_video_comment_reply`, `set_video_comment_resolved`, `delete_video_comment`. They are listed and callable only for a user with the flag; for anyone else a call answers `Unknown tool` before metering.
- An agent's upload (`agent-upload.ts`) sends its parts to a signed URL that works for 6 hours. The server keeps the parts' etags beside the file, under `<object key>.parts/`, and `request_video_file_upload` signs a new URL with only the missing parts, so an upload can stop and go on. R2 drops an unfinished upload after 7 days: the next part answers 410 `upload_expired`, and the file starts over. Finalizing joins the parts, then reads a draft's length, size and poster with the ffmpeg container, where the browser does that for the web app. A draft that ffmpeg can't read is `invalid_video` and takes another file in its place, and one sent while the container is down is `processing_failed` until it is finalized again. Another file always gets a new object key, because the container keeps its copy of a video by key. A draft over 1 GiB isn't read and has no poster. Assets are never read, so that a batch of footage doesn't take every container; the agent gives their length.
- An agent's draft is a version from the start, before its file is here: it can be commented on, and the page says that it isn't uploaded yet. A draft from the browser gets its number when its upload completes, so an abandoned one leaves no gap.
- The review page on the creator's own computer (`review.ts`, `public/video-review.mjs`, `/review/videos/<id>`). `request_video_review` returns a shell command that downloads the script from the deployment and runs it. The script serves the page on `localhost`, from port 4777, plays the files it has a path for from disk, and passes every other request on to the site with a review key.
  - The key is signed for one user and one video, for 24 hours. `ownedVideo`, `ownedFile` and `ownedComment` refuse it anything outside that video, and only the page's own read, the comment functions and the file routes accept it. It can't be revoked before it ends, except by changing `TOKEN_ENCRYPTION_KEY`.
  - The key stays in the script. The browser never gets it. The script answers only `localhost`, only its own page, and sends every other address back to the page.
  - The file paths stay on the computer. The site learns only which file ids are there (`x-glendy-on-disk`), and shows those as "On this computer".
  - The page asks for changes every 5 seconds while it is visible. That read trusts the key and doesn't ask PostHog about the flag.
  - A file plays only while it has the size and time it had when it was given, so a cut exported over an older one doesn't play as that version.
  - State is in `~/.glendy/reviews/<videoId>/`. Deleting the folder ends that server within a minute.
- The page (`video-detail.tsx`) has the player with Comments, Files and Versions as tabs beside it. **Wide view** gives the player the full width and puts the tabs underneath, without stopping the video. Below `lg` they are always underneath.
- Shared parts, for any screen that shows a video or a file:
  - `VideoPlayer` (`video-player.tsx`): timeline marks, speed, sound, full screen, the wide view, and YouTube's keys. The page's cut, the file viewer and the editor's Original post use it.
  - `FileViewer` (`file-viewer.tsx`): any file full screen. Video, audio, a picture that zooms, a PDF in the browser's own reader (up to 100 MB) and text (up to 1 MB). Anything else, and what this browser can't read, gets its icon and Download. The video page, the calendar's post sheet and Uploads use it.
  - `FullScreenViewer` (`full-screen-viewer.tsx`): the window under `FileViewer`, and under the carousel Preview's full-size slides.
  - Files are served with a policy that stops the browser's PDF reader, so the page hands the reader the bytes as a blob that can only be a PDF.
- The cron removes uploads left unfinished for 7 days (`pruneVideoFiles`), but never a version.

## What it checks

- The empty page, New video, and the new project's empty sections.
- Six files at once: each kind, the bytes in local R2, and a file of two parts joined whole.
- Each kind full screen: a video plays, a picture zooms, audio has a player, captions show their words, a PDF opens in Chrome's reader, and a project file can only be downloaded. The filmstrip and arrow keys change files, and opening one pauses the cut. Download gives back the original bytes. Delete asks first, then removes the row and the object.
- Two drafts: v1, then v2 on top and in the player. Switching to v1 shows its note and survives a reload. A seek is answered with 206.
- The player: speed, mute, K and the arrow keys, full screen, and the wide view while the video plays on. A mark on the timeline moves the player and brings the Comments tab back.
- Review comments: writing one pauses the player, it is saved at that moment, and its time moves the player back there. One whose answer was lost posts once. Reply, Resolve, Reopen and Delete, with the open count on the version.
- A draft sent with no connection fails on the page, with the version before it still in the player.
- A part is sent three times before a draft counts as failed, which keeps the file and its note for Try again. When only the answer to the completion was lost, Try again makes no second version, also after leaving the page and coming back.
- The list's badge, count and poster.
- With the flag off, for the same user and the same rows: no sidebar entry, 404 on both pages and all file routes, and a direct server function call refused.

`npm run verify:mcp-video-projects` (port 3190, needs Docker and ffmpeg) does it as an agent over JSON-RPC, with billing on and the flag decided by the user's verified email in a local PostHog `/flags` stand-in:

- The user without the flag has none of the tools, and calling one is `Unknown tool`, not metered.
- The returned `uploadCommand` sends assets (a document, a photo, audio, and 26 MiB of footage in two parts), a 26 MiB draft in two parts and a vertical draft. They come back byte for byte, the drafts as v1 and v2 with what the real container read. The footage and the first draft stop after one part and go on with the other. A forged URL, a missing part, an early finalize and a PDF named `.mp4` are refused, and the right file then takes the PDF's place.
- The agent reads the creator's comment, adds one of its own, replies and resolves. A moment after the end is `past_end`.
- The file and poster URLs work without a session, and not without their signature.
- The creator's own page plays the agent's v2 and shows its comment and reply, and the list shows its poster.
- The agent and the creator comment on v3 while its file is still on the computer. The page has no player then, and plays v3 once the file arrives.
- The agent answers a comment with proof: a new version, the moment in it, a still, a clip and a file no browser shows. On the review page the first two show from disk with nothing uploaded, and the third says it isn't here yet. The moment opens the new version there, with the comment still in view. Uploaded, all three come back byte for byte, on the creator's page too, and deleting a reply deletes its file. The prompt is copied from the page.
- The review page, in a browser that has never logged in, plays v4 and the footage with nothing of them in the cloud. A comment at 0:02 is in the database at once, the agent's reply appears by itself, and the next version joins the list without taking the one that plays out of the player. `/calendar` and the rest lead back to it. The browser never gets the key, and the key opens neither the same creator's other video nor the app. With its server stopped, the page says so, keeps the text, and goes on when the command runs again.
- Delete removes the object, archive hides the video, and a refused call isn't metered.

The rest, such as another user's access, signed URLs, simultaneous drafts and retried completions, is in `src/server/videos/videos.test.ts`. `scripts/video-review.test.ts` runs the local script before a stand-in for the site: ranges, refused addresses, hosts and origins, Safari's downloads, commands run at once, a file written over, and a key that has ended.
