---
paths:
  - 'src/server/mcp/**'
  - 'src/routes/_app/mcp.tsx'
  - 'src/lib/agent-guide.ts'
  - 'src/server/carousel/preview.ts'
  - 'src/routes/api/mcp.ts'
  - 'src/routes/api/oauth/**'
  - 'src/routes/oauth.authorize.tsx'
  - 'src/server/carousel/tools.ts'
  - 'src/server/carousel/ask-agent.ts'
  - 'src/server/publish/tools.ts'
  - 'src/server/paging.ts'
  - 'src/server/input-issues.ts'
  - 'src/server/refusals.ts'
  - 'src/server/remote-file.ts'
  - 'src/server/library/upload-media.ts'
  - 'src/server/library/upload-own-host.repro.test.ts'
  - 'scripts/verify-mcp-refusals.ts'
  - 'scripts/verify-mcp-schedule.ts'
  - 'scripts/verify-mcp-frames.ts'
  - 'scripts/verify-mcp-parallel-frames.ts'
  - 'scripts/verify-mcp-uploads.ts'
  - 'scripts/verify-mcp-styles.ts'
  - 'scripts/verify-mcp-board-ops.ts'
  - 'scripts/verify-mcp-caption.ts'
  - 'scripts/verify-mcp-slide-comments.ts'
  - 'scripts/verify-mcp.ts'
  - 'scripts/verify-mcp-replies.ts'
  - 'scripts/verify-mcp-worker.ts'
  - 'src/server/styles/edit.ts'
run:
  - npx vitest run src/server/mcp src/server/paging.test.ts src/server/input-issues.test.ts src/server/library/upload-media.test.ts src/server/library/upload-own-host.repro.test.ts src/server/remote-file.test.ts src/server/carousel/tools.test.ts src/server/carousel/preview.test.ts src/server/carousel/browser.test.ts
  - npm run verify:flow -- --features analytics
  - npm run verify:mcp
  - npm run verify:mcp-parallel-frames
  - npm run verify:mcp-styles
  - npm run verify:mcp-frames
  - npm run verify:mcp-board-ops
  - npm run verify:mcp-refusals
  - npm run verify:mcp-schedule
  - npm run verify:mcp-caption
  - npm run verify:mcp-slide-comments
  - npm run verify:mcp-replies
---

# MCP Server

The MCP page (`/mcp`, where onboarding ends; its proof runs in `verify:mcp` and the onboarding finish of `verify:flow`) and the MCP server at `/api/mcp`: OAuth, brand-scoped call metering, hosted-AI tool gating, the auto-reply tools gated per user by the `comment-auto-reply` flag, `upload_media` (including this deployment's public starter-style, `/site/`, and `/blog-media/` URLs), `get_frame`, the board tools, the slide comment tools, and the getting-started guide as instructions, prompt and resource.

Proof: `verify:mcp` and the `verify:mcp-*` scripts drive it over real JSON-RPC on fresh local Workers, each ending in `PASS`.

Details: [docs/verify/mcp.md](../../../../docs/verify/mcp.md)
