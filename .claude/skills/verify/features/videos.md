---
paths:
  - 'src/server/videos/**'
  - 'src/server/feature-flags.ts'
  - 'src/lib/feature-flags.ts'
  - 'src/lib/videos.ts'
  - 'src/lib/video-share.ts'
  - 'src/server/mcp/video-share-tools.ts'
  - 'src/server/notifications/**'
  - 'src/lib/notifications.ts'
  - 'src/server/mcp/notification-tools.ts'
  - 'src/routes/_app/videos*'
  - 'src/routes/review.videos*'
  - 'src/routes/watch*'
  - 'public/video-review.mjs'
  - 'src/routes/api/video-files/**'
  - 'src/components/videos.tsx'
  - 'src/components/agent-handoff.tsx'
  - 'src/lib/agent-handoff.ts'
  - 'src/components/video-detail.tsx'
  - 'src/components/video-comments.tsx'
  - 'src/components/video-thumbnails.tsx'
  - 'src/components/waiting-replies.tsx'
  - 'src/components/video-upload.ts'
  - 'src/components/video-player.tsx'
  - 'src/components/video-share.tsx'
  - 'src/components/guest-comments.tsx'
  - 'src/components/file-viewer.tsx'
  - 'src/components/full-screen-viewer.tsx'
  - 'src/lib/file-kind.ts'
  - 'src/server/publish/agent-upload.ts'
  - 'src/server/carousel/processor.ts'
  - 'containers/media/**'
  - 'scripts/verify-videos.ts'
  - 'scripts/verify-mcp-video-projects.ts'
run:
  - npm run verify:videos
  - npm run verify:mcp-video-projects
---

# Video projects

A video's project files, its finished cuts and the review comments on them, at `/videos` (behind the `video-editing` flag).

Proof: `verify:videos` finds that New video shows no prompt until an agent is connected and that copying it makes no video, then runs the copied prompt's `create_video` over MCP. It uploads footage, a picture, audio and a 26 MB project file in two parts, opens each kind full screen, downloads and deletes one, uploads two drafts, switches between them, and uses the player: speed, mute, keys, the wide view and full screen. It comments on a moment, replies, resolves, reopens and deletes. It opens the pages in Arabic and German: they mirror, and sentences and file sizes read in order. Then it restarts the Worker with the flag off: the sidebar entry is gone, both pages answer 404, and the file, part and poster routes and a server function refuse the same signed-in user.

`verify:mcp-video-projects` does the same as an agent over MCP: it creates a video, uploads an asset and two drafts with the returned commands, reads them back, reads, answers and resolves review comments, attaches proof to a reply, which goes to Uploads and stays there, goes on with a stopped upload, shares the video by link and takes that back, uses the Share window and reads the invite emails, asks for access and answers that, opens the page behind the link as a stranger, an invited guest who signs in with the emailed code, someone who wasn't invited, and the creator, reads there the comments written for everyone and none of the team's own, comments there as a guest who confirms their email after writing, answers that guest, reads the email they get, opens its link, has the agent write another answer that reaches the guest only once it is sent, reviews, undoes, discards and sends such answers on the creator's page, and stops these emails, comments on a version whose file isn't uploaded yet, reviews two cuts from disk on the localhost page that `request_video_review` serves, and opens the creator's page, which plays them. There **Edit with AI** copies a prompt that brings a new chat up to speed on the video, whose first two calls it runs. It copies the prompt for a thumbnail, makes a horizontal and a vertical board with it, puts the kept designs on the video, downloads, opens and deletes them. A user without the flag gets `Unknown tool`.

Details: [docs/verify/videos.md](../../../../docs/verify/videos.md)
