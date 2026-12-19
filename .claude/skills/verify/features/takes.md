---
paths:
  - 'src/server/carousel/take*'
  - 'src/server/carousel/tools.ts'
  - 'src/server/carousel/versions.ts'
  - 'src/server/carousel/ask-agent.ts'
  - 'src/server/carousel/agent-edits.ts'
  - 'src/routes/_app/carousels.$conversionId_.$carouselId_.slides.$slideId.tsx'
  - 'src/components/carousel-editor/takes/**'
  - 'src/components/carousel-editor/glendy-chat.tsx'
  - 'src/lib/takes.ts'
  - 'src/lib/questions.ts'
  - 'src/server/carousel/questions.ts'
  - 'src/components/carousel-editor/questions.tsx'
  - 'scripts/verify-editor.ts'
  - 'scripts/fake-ai.ts'
  - 'src/server/carousel/functions.ts'
  - 'src/server/carousel/render.ts'
  - 'src/server/carousel/keys.ts'
  - 'src/routes/render.carousels.$carouselId.tsx'
  - 'src/components/carousel-editor/editor.tsx'
  - 'src/components/carousel-editor/live-slots.tsx'
  - 'src/components/carousel-editor/workspace.tsx'
  - 'src/lib/live-work.ts'
run:
  - npm run verify:flow -- --features takes
---

# Slide takes

Glendy's own draft in the editor (the built-in agent, off for launch).

Proof: A failed draft builds live on Try again, a draft that asks questions first, and the chat sheet at 390px.

Details: [docs/verify/takes.md](../../../../docs/verify/takes.md)
