---
paths:
  - 'src/server/carousel/**'
  - '!src/server/carousel/take*'
  - '!src/server/carousel/library-photos.ts'
  - 'src/server/posts/**'
  - 'containers/**'
  - 'src/routes/_app/carousels.*'
  - '!src/routes/_app/carousels.$conversionId_.$carouselId_.slides.$slideId.tsx'
  - 'src/routes/api/conversions/**'
  - 'src/routes/api/exports/**'
  - 'src/routes/api/render/**'
  - 'src/routes/render.carousels.$carouselId.tsx'
  - 'src/components/carousel-slide.tsx'
  - 'src/components/style-picker.tsx'
  - 'src/components/style-preview.tsx'
  - 'src/components/carousel-editor/**'
  - '!src/components/carousel-editor/takes/**'
  - '!src/components/carousel-editor/glendy-chat.tsx'
  - '!src/components/carousel-editor/uploads.tsx'
  - 'src/lib/agent-actor.ts'
  - 'src/lib/carousel*.ts'
  - 'src/lib/html-layer.ts'
  - 'src/lib/safe-zones.ts'
  - 'src/lib/pan-zoom.ts'
  - 'src/components/full-screen-viewer.tsx'
  - 'src/components/video-player.tsx'
  - 'src/lib/layer-clipboard*.ts'
  - 'src/lib/slide-layouts.ts'
  - 'src/lib/questions.ts'
  - 'src/lib/fonts.ts'
  - 'src/lib/jpeg.ts'
  - 'src/lib/byte-range.ts'
  - 'scripts/fake-apify.ts'
  - 'scripts/fake-ai.ts'
  - 'scripts/verify-editor.ts'
  - 'scripts/verify-export.ts'
  - 'scripts/verify-share-post.ts'
  - 'scripts/verify-landscape.ts'
  - 'scripts/verify-handoff.ts'
  - 'scripts/fixtures/**'
  - 'src/components/carousel.tsx'
  - 'src/components/from-this-video.tsx'
  - 'src/components/agent-handoff.tsx'
  - 'src/lib/agent-handoff.ts'
  - 'src/lib/format.ts'
  - 'src/server/glendy-agent.ts'
  - 'src/lib/brand-kit.ts'
  - 'src/routes/_app/brand.tsx'
  - 'src/server/brand-functions.ts'
run:
  - npm run verify:flow -- --features carousels
  - npm run verify:handoff
---

# Video to carousel

Video to carousel and the carousel editor: convert, draft, edit, photo layers, export, Remove captions, Share.

Proof: A conversion runs to ready on the fake Apify and fake AI, each editor edit is a D1 revision with undo and redo, the export zip's JPEGs match the editor's drawing, and Share posts through the fake Meta. With Glendy's agent off, `verify:handoff` finds that Convert shows no prompt until an agent is connected and that copying it starts nothing, then runs the copied prompt's `convert_post` over MCP and watches the board fill in.

Details: [docs/verify/carousels.md](../../../../docs/verify/carousels.md)
