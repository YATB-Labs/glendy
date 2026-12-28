---
paths:
  - 'src/server/videos/**'
  - 'src/server/feature-flags.ts'
  - 'src/lib/feature-flags.ts'
  - 'src/lib/videos.ts'
  - 'src/routes/_app/videos*'
  - 'src/routes/api/video-files/**'
  - 'src/components/videos.tsx'
  - 'src/components/video-detail.tsx'
  - 'src/components/video-upload.ts'
  - 'scripts/verify-videos.ts'
run:
  - npm run verify:videos
---

# Video projects

A video's project files and its finished cuts, at `/videos` (behind the `video-editing` flag).

Proof: `verify:videos` starts a video, uploads footage, a picture, audio and a 26 MB project file in two parts, previews, downloads and deletes one, uploads two drafts, switches between them and seeks. Then it restarts the Worker with the flag off: the sidebar entry is gone, both pages answer 404, and the file, part and poster routes and a server function refuse the same signed-in user.

Details: [docs/verify/videos.md](../../../../docs/verify/videos.md)
