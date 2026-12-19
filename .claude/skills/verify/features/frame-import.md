---
paths:
  - 'src/server/carousel/import-frames.ts'
  - 'src/components/carousel-editor/carousels-panel.tsx'
  - 'src/server/carousel/ask-agent.ts'
  - 'scripts/verify-import-frames.ts'
run:
  - npx vitest run src/server/carousel/import-frames.test.ts src/server/carousel/takes.test.ts src/server/mcp/protocol.test.ts
  - npm run verify:import-frames
---

# Frame import across carousels

Copying slides or board frames from another carousel of the same brand.

Proof: `verify:import-frames` imports frames from another carousel of the brand and ends `ALL PASS`.

Details: [docs/verify/frame-import.md](../../../../docs/verify/frame-import.md)
