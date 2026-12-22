---
paths:
  - 'src/server/publish/agent-upload.ts'
  - 'src/server/publish/import-video.ts'
  - 'src/server/remote-file.ts'
  - 'src/server/publish/tools.ts'
  - 'src/server/publish/media.ts'
  - 'src/server/library/media-upload.ts'
  - 'src/routes/api/media/$mediaId.parts.$partNumber.ts'
  - 'src/server/carousel/processor.ts'
  - 'containers/media/**'
  - 'scripts/verify-mcp-video.ts'
run:
  - npx vitest run src/server/publish/agent-upload.test.ts src/server/publish/tools.test.ts
  - npm run verify:mcp-video
---

# MCP video upload and publishing

An agent uploads a video from its disk or a public URL and posts it, now or scheduled.

Proof: `verify:mcp-video` runs the returned upload command on a two-part video, and the fake platforms receive the same bytes, with the cover and trial settings. It does the same with a public video that the Worker downloads. The calendar shows both posts.

Details: [docs/verify/mcp-video.md](../../../../docs/verify/mcp-video.md)
