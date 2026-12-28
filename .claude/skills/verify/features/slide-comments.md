---
paths:
  - 'src/lib/slide-comments.ts'
  - 'src/lib/agent-handoff.ts'
  - 'src/server/carousel/comments.ts'
  - 'src/server/library/files.ts'
  - 'src/routes/api/uploads/**'
  - 'src/components/agent-handoff.tsx'
  - 'src/components/carousel-editor/slide-comments.tsx'
  - 'src/components/carousel-editor/comment-files.tsx'
  - 'src/components/carousel-editor/use-slide-comments.ts'
  - 'src/components/carousel-editor/comment-threads.ts'
  - 'src/components/carousel-editor/use-carousel-live.ts'
  - 'src/components/carousel-editor/workspace.tsx'
  - 'src/components/carousel-editor/workspace-fit.ts'
  - 'scripts/verify-slide-comments.ts'
  - 'scripts/verify-mcp-slide-comments.ts'
run:
  - npm run verify:slide-comments
  - npm run verify:mcp-slide-comments
---

# Slide comments

Comments in the carousel editor, pinned to a slide or on the board as a whole, which the creator and their AI agent answer in threads.

Proof: `verify:slide-comments` drives the board at 1440px, 1100px, in Arabic and on a 390px phone. It adds comments by mouse, keyboard and touch, replies, edits, deletes with Undo, resolves and reopens, deletes a commented slide and brings it back, fails a save, comments on the board as a whole, attaches files and finds them in Uploads, shows an agent's reply without a reload, and opens the prompt for the agent.

`verify:mcp-slide-comments` does the agent's side over MCP: it lists the comments on slides and on the board, replies to them, and reads and attaches files.

Details: [docs/verify/slide-comments.md](../../../../docs/verify/slide-comments.md)
