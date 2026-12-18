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

A creator copies slides or board frames from another carousel of the same brand into the open one ([design](../../../../docs/design/frame-reuse.md)): in the editor's **Carousels** rail panel, over MCP with `import_frames`, or by asking Glendy in the board chat.

## Sub-features

- `importFrames` in `src/server/carousel/import-frames.ts`: deep copies with fresh `sl_`/`ly_` ids in one revision (one undo), same-brand only (`source_not_found` otherwise), `batchId` retries import once. Photos: shared within one conversion, uploads picked again through `usePhotoForCarousel`, anything else copied once into an `import` row (`carousel_photo_import_unique`); photo layers and html `<img src="photo:…">` are rewritten. Coordinates are copied as-is across aspects.
- Tools in the shared `TOOLS`: `import_frames`, and `list_carousels` (by `carouselId` or `brandId`, with a title `query`). In the board chat (`READS_ANY_CAROUSEL` in `ask-agent.ts`, `runChatCall` in `takes.ts`), `get_carousel` and `get_frame` may name another carousel of the same brand; every write is forced to the open carousel.
- `CarouselsPanel`: the brand's other draft carousels with three previews, slide count and last edit, a title search, a drill-down to pick slides in order (numbered badges), **Also add to the end of Final Carousel** (on by default), **Import N slides** with an Undo toast, and dragging a slide onto the board (`FRAME_DRAG`, `Workspace`'s `onDropFrame`). On phones it is a tall sheet in the dock.

## Verification

`npm run verify:import-frames` (port 3146, fresh local state, Chrome headless) seeds a user with two brands and an MCP token, then:

- Over MCP JSON-RPC: builds Part 1 (hook, an upload photo, the inline-SVG CTA slide), finds it with `list_carousels`, imports the CTA into Part 2 with fresh ids and identical html, retries the same `batchId` (same revision), imports the photo slide (Part 2's own `ph_` copy, rendered by `get_frame`), is refused another brand's carousel, and undoes.
- In the editor: opens the Carousels panel (only Part 1 listed), picks slides 3 then 1, imports them to the end of the Final Carousel, Undo on the toast, drags the photo slide onto the board, and captures the phone sheet at 390px.

Pass ends `ALL PASS (media in <dir>)`; screenshots and a webm of the desktop run land in `VERIFY_MEDIA` (default `$TMPDIR/glendy-verify/import-frames-<ts>`).
