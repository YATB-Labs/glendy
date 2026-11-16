# Carousel editor

Phase 1 of [video to carousel](video-to-carousel.md) prepares a creator's video: Glendy downloads it, transcribes it, and draws one storyboard frame per second. Phase 2 turns that prepared video into a carousel the creator downloads. In v1 the creator builds it by hand: each slide is a moment of the source video with text on top. The creator scrubs the video to pick each frame, turns transcript lines into slides, adds, removes and reorders slides, and edits each slide in a Canva-like way. Then they download the slides as JPEGs.

Every edit is a typed operation on one document. The editor, a future MCP server and Glendy's built-in agent all send the same operations. So when agentic creation and editing arrive later, an agent can do anything a person can, and a person can undo anything an agent did.

- Design canvas: [Glendy carousel editor](https://claude.ai/artifact/1FQ2ijP162DediygLCYgi1) (desktop and 390px phone).
- Clickable prototype: `/dev/carousel-editor` in `npm run dev`. It runs on the Phase 1 test video with fixture data and saves nothing. Production answers 404. See "The prototype" below.

## Scope

| | v1 (the next build) | Later |
| --- | --- | --- |
| Creating | Manual. **Make a carousel** opens a one-slide carousel, and **+** on a transcript line adds a slide on that moment with the line as its headline | Glendy writes the first draft (Claude Sonnet 5.5), with options for tone, slide count and hook style |
| Versions | Any number of carousels per conversion: **New carousel** and **Duplicate** | Side-by-side compare |
| Slides | Add, duplicate, delete, reorder, per-slide frame, crop and zoom | Slide templates, blank color slides |
| Layers | Text in TikTok Sans with an outline or a pill, rectangles, circles | More fonts and brand fonts, rotation handle, stickers, uploaded images (a logo), lines and arrows |
| Editing | Move, resize, snapping, layer order, undo and redo, keyboard shortcuts, "Use this style on every headline", Script view | Multi-select, copy and paste between slides, brand kit, contrast warnings, history panel |
| Export | 1080-wide JPEGs at 4:5, 1:1 or 9:16, downloaded as a zip | Video slides, PDF |
| Publish | None. The creator posts the downloaded images | Hosting and carousel publishing (a separate workstream) |
| Agents | Every operation exists headless, with an MCP-ready schema | Agentic creation and editing, MCP server, "Ask Glendy" chat in the editor |

## Starting a carousel

### Make a carousel

The ready view on `/carousels/$conversionId` (video, transcript, storyboard) gains one primary button, **Make a carousel**. It calls `createCarousel` and opens the editor on a carousel with one slide: the frame at 0:00 and a headline that says "Your words here", in the default text style. No model runs, so the editor opens at once, and nothing can fail except a conversion that isn't ready.

From there the creator builds the carousel by hand:

- **+ on a transcript line** in the slide panel adds a slide right after the current one. The new slide's frame sits 0.8 second into that line (or at its middle when the line is shorter), and its headline is the line's text. A creator can turn a talk into a rough carousel in a few clicks, then trim the words.
- **Add slide** in the strip adds a slide on the current slide's frame with "Your words here".
- **Duplicate** copies a slide with all its layers.

A carousel has no generation status. It exists as a draft from the moment it is made, and export is a separate record.

| `CarouselError` | Shown as |
| --- | --- |
| `not_ready` | This video isn't prepped yet. **Make a carousel** works as soon as it is. |
| `not_found` | That carousel is gone. |

### Frames: the video in the editor, extracted only on export

A slide stores a time (`frame.timeMs`), never an image. The editor shows that time from the source video itself, and Glendy extracts a full-size JPEG only when the creator exports.

- **Canvas.** One `<video>` element plays the source file from `/api/conversions/$conversionId/assets/$assetId`. That route already answers Range requests, so the browser seeks without downloading the whole file. The canvas pauses it at the slide's `timeMs` and draws the layers on top. Scrubbing moves the same element.
- **Slide strip, Script view and export preview.** Each thumbnail shows the storyboard cell for its second. The cells exist from Phase 1 and are small, so 20 thumbnails cost a few sheet images, not 20 video decoders. A thumbnail can be up to half a second off the exact frame, which a 160px tile hides.
- **Export.** `exportCarousel` asks the ffmpeg container for every slide's exact frame in one call, then renders the slides (see "Export and download" below).
- **Same frame on both sides.** A browser seek and an ffmpeg seek can land one frame apart. Glendy snaps `timeMs` to the start of a video frame when it saves (Phase 1's probe gives the frame rate), so both show the same frame.

### Routes and versions

- `/carousels` lists conversions as today. A conversion with carousels shows the first slide of the newest one as its cover and "3 carousels" in its detail line.
- `/carousels/$conversionId` stays the progress and ready view, now with **Make a carousel** and the list of that conversion's carousels.
- `/carousels/$conversionId/$carouselId` is the editor.
- The editor's title menu lists the conversion's other carousels, **New carousel** (a fresh one-slide carousel) and **Duplicate**. There is no cap on carousels per conversion, since making one costs nothing.

## The editor

### Layout

```
┌───────────────────────────────────────────────────────────────────────────────────────┐
│ ← Video to carousel   A week in the Bay   Saved      Undo Redo  [4:5|1:1|9:16] Script Export │
├────────┬──────────────────────────────────────────────────────────┬─────────────────┤
│ 1 ▣    │            ( Text  Box  Circle │ Adjust photo  ? )        │ Slide 3          │
│ 2 ▣    │                 ┌────────────────┐                       │ What you said    │
│ 3 ▣ ◀  │                 │                │                       │ around here      │
│ 4 ▣    │                 │   the slide    │                       │  0:07 One. Ship… │
│ 5 ▣    │                 │                │                       │ Zoom photo ──●── │
│ 6 ▣    │                 └────────────────┘                       │ Duplicate Delete │
│        │  ┌ Frame for slide 3 · 0:08                  −1s  +1s ┐  │                  │
│ + Add  │  │ [I spent…][Here are three…][One. Ship…▮][Two…][Three…] │  │ Layers on slide 3│
│  slide │  │      2           ③              4      5   6       │  │  Text · Ship…    │
│        │  └ At 0:08 you said: "One. Ship before you feel ready." ┘  │  Photo · 0:08    │
└────────┴──────────────────────────────────────────────────────────┴─────────────────┘
  12rem                       canvas area (zinc-50)                          20rem
```

The editor fills the window below the app bar, and nothing scrolls the page. Each column scrolls on its own.

- **Top bar.** Back link, the title as an inline-editable field (`doc.setTitle` on blur), the save state, Undo and Redo, the slide shape as a pill segmented control, the **Script** toggle, and **Export** as the one primary button.
- **Slide strip, left.** Numbered thumbnails drawn by the same renderer as the canvas, over storyboard cells. Drag to reorder, or press ⌥↑ and ⌥↓. Hover or focus shows Duplicate and Delete. **Add slide** sits at the end as a dashed rounded tile. A new slide takes the current slide's frame and a headline that says "Your words here".
- **Canvas, center.** The slide at the largest size that fits, on `zinc-50`, with a floating pill toolbar above it: Text, Box, Circle, **Adjust photo**, and `?` for shortcuts.
- **Frame timeline, under the canvas.** This is where a slide's frame changes. See the next section.
- **Inspector, right.** With nothing selected it shows the **slide panel**: what was said around this frame (each line with **+** to make it a new slide), photo zoom, Duplicate and Delete. With a layer selected it shows the **layer panel** (below). Both end with the slide's layer list, front to back, with the photo at the bottom.

### Pick a frame: the timeline

Thomas asked for a per-slide scrubber with the transcript alongside. Glendy shows the whole source video as one horizontal track, because a timeline answers two questions at once. It shows where this slide sits, and it shows how the whole carousel maps onto the video.

- **The track** is the video's length. Transcript segments sit on it as soft blocks with their text. The block under the handle turns `brand-100`.
- **Markers** show every other slide's frame as a numbered circle. Clicking a marker selects that slide.
- **The handle** is this slide's frame. Dragging it plays the source `<video>` live inside the canvas, with the slide's layers on top, so the creator sees the real result while scrubbing. Releasing sends one `slide.setFrame`, and the video stays paused on that frame.
- **Under the track:** "At 0:08 you said: 'One. Ship before you feel ready.'"
- **Fine control:** −1s and +1s buttons. On the focused handle, ← and → step 1 second, and with Shift they step 0.1 second.
- **Storyboard filmstrip (build, not in the prototype):** the track's background shows the storyboard cells, one per second. They already exist, so this costs no new media work.
- **From the transcript:** the slide panel lists the lines around the frame. Clicking a line moves the frame into that line, 0.8 second in or to its middle. Its **+** makes the line a new slide instead.

The handle is a real `role="slider"` with `aria-valuetext` set to the time and the line, for example "0:08: One. Ship before you feel ready."

### The layer panel

| Section | Controls |
| --- | --- |
| Text | The words (a textarea mirrors the inline edit), size in px at 1080 wide, weight (Regular, Bold, Heavy), align (Left, Center, Right), text color, outline (None or a color), pill behind text (None or a color). No font picker in v1: every layer is TikTok Sans |
| Shape | Fill, opacity |
| Style | **Use this style on every headline** (or body). One batch of `layer.update` ops across slides, so one Undo reverts it |
| Order | Forward, Back, Delete |

**Default text style.** TikTok Sans, white, with a black outline and no pill, the look of TikTok's classic caption text. The outline is `-webkit-text-stroke` at 14% of the font size with `paint-order: stroke fill`, so it grows outward and the letters keep their weight. The pill stays one click away for the boxed look.

Colors are six swatches (white, black, Cornflower, yellow, pink, green) plus a hex field. They are the creator's content colors, stored in the document. The UI chrome keeps using `brand-*` and `zinc`.

### Canvas interactions

- Click selects. Drag moves. A right-edge handle sets a text box's width, so the text rewraps. A corner handle scales a text layer (box and font size together) or a shape.
- Double-click or Enter edits text in place. Esc or a click outside commits it as one `layer.update`.
- **Adjust photo** puts the slide in crop mode with a `brand-500` ring and the hint "Drag to move the photo. Zoom in the panel." Dragging pans `crop.cx` and `crop.cy`. The zoom slider sets `crop.zoom` from 1 to 3. The photo always covers the slide, so no gaps appear.
- **Snapping guides:** while a layer moves, its left edge, center and right edge snap to the slide's center line and to a 6% safe margin, within 1.5% of the slide. A 1px `brand-500` line shows each active guide. Layer-to-layer snapping and equal spacing come later.
- Drags, resizes and slider moves stay local until release and send one op. Typing sends one op on blur or after 1 second idle. One gesture is one undo step.

### Script view

**Script** swaps the canvas for every slide's words in one list: a thumbnail, the time and the line said there, and a field for each headline and body layer. A writer can fix the whole script in one pass. Each field writes `layer.update { text }` to its layer. The slides keep one source of truth, so no script field exists apart from the layers.

### Keyboard shortcuts

`?` opens this sheet. Shortcuts are skipped while focus is in a field or in text being edited.

| Keys | Does |
| --- | --- |
| T | Add text |
| Enter, double-click | Edit the selected text |
| Arrows, Shift+arrows | Nudge the selected layer 0.5% or 5% |
| ⌘D | Duplicate the layer, or the slide when nothing is selected |
| ⌘] and ⌘[ | Bring forward, send back |
| Delete | Remove the selected layer |
| ⌘Z and ⇧⌘Z | Undo and redo |
| Page Up and Page Down | Previous and next slide |
| ⌥↑ and ⌥↓ | Move the slide up or down |
| ← and → on the frame handle | Frame 1 second earlier or later (Shift: 0.1 second) |
| Esc | Deselect, leave crop mode, close a sheet |

### Phones (390px)

Phones get review and quick fixes. Layout work happens on desktop.

- Order top to bottom: the top bar (it wraps), the canvas at full width, the frame timeline, a horizontal slide strip, then the inspector.
- In the build, the inspector becomes a bottom sheet that opens when a layer is tapped. The prototype stacks it below to keep the code small.
- Drag, the timeline, text editing, reorder and delete all work by touch. Shortcuts and the `?` button are hidden.

## Export and download

v1 ends at a download. Hosting the images and publishing carousels to Instagram, Facebook and TikTok is a separate workstream that will start from the export records below.

**Export** opens a sheet. It shows the slides in order and the size ("4:5 · 1080 × 1350 JPEG · best for Instagram and Facebook"). **Export and download** then renders.

| Shape | Size | For |
| --- | --- | --- |
| 4:5 | 1080 × 1350 | Instagram and Facebook feed carousels (default) |
| 1:1 | 1080 × 1080 | Square grids, Facebook |
| 9:16 | 1080 × 1920 | TikTok photo posts, Stories |

The shape belongs to the document (`doc.setAspect`) and not to the export, because it changes the layout the creator approves. When the creator switches to 9:16, the layers keep their relative positions and sizes, and the photo re-covers the slide around the same focus point. Export never reflows anything behind the creator's back.

- `exportCarousel(actor, { carouselId, revision })` extracts each slide's frame with the ffmpeg container, renders each slide to a JPEG, and writes the JPEGs and a zip to R2. A `carousel_export` row records them in order. The same carousel at the same revision exports once, so a double click or a retried call returns the same export.
- When the export finishes, the browser starts the zip download, and the sheet turns into the success state: "Your first carousel is ready", the mascot wiggling, then **Download .zip** (again) and **Keep editing**. The first export a brand makes is the milestone, so it may get a confetti burst (`motion-safe:` only). Later exports say "Your carousel is ready" with no confetti.
- The zip holds `01.jpg` to `NN.jpg`, so the images sort in slide order wherever they land.

### One renderer

The canvas, the strip thumbnails, the export preview and the exported JPEG all come from one slide component that draws a document slide at any width. Geometry is stored as fractions of the slide, and text size is a fraction of the slide's width, so a 160px thumbnail and a 1080px export are the same picture. Export loads that component on a render-only route and screenshots it with Cloudflare Browser Rendering, one browser session per export for all slides. Browser Rendering is headless Chrome, the same engine that draws the editor, so outlines, pills that wrap across lines and line breaks come out as the creator saw them. TikTok Sans is a bundled `woff2` file that the editor and the renderer both load, so neither falls back to another font.

The alternative was Satori, a library that turns JSX into an SVG inside the Worker without a browser. It is cheaper and faster, but it implements only part of CSS. It has no `box-decoration-break`, so a pill that wraps renders differently, and its text layout is its own, so a line can break at a different word than in the editor. Thomas asked for an export that matches the editor exactly, which rules it out.

## Agents and MCP: one operation layer

### The document

A carousel is one JSON document, checked by zod on every write. Geometry is normalized: `x` and `w` are fractions of the slide's width, and `y` is a fraction of its height. Every size (a text box's width, a shape's width and height, the font size) is a fraction of the slide's width, so a circle stays round and text keeps its size when the shape changes.

```ts
const Id = z.string().regex(/^[a-z]{2}_[A-Za-z0-9]{8,}$/) // made by the client, so retries and optimistic UI agree
const Color = z.string().regex(/^#[0-9a-f]{6}$/)
const Font = z.enum(['TikTok Sans']) // more fonts later are new enum values, so documents never migrate

const Base = { id: Id, x: z.number(), y: z.number(), w: z.number().positive(), rotation: z.number().default(0), opacity: z.number().min(0).max(1) }
const Layer = z.discriminatedUnion('type', [
	z.object({
		type: z.literal('text'), ...Base, // height follows the text
		text: z.string().max(500), font: Font, size: z.number().positive(), weight: z.union([z.literal(400), z.literal(700), z.literal(800)]),
		color: Color, align: z.enum(['left', 'center', 'right']), outline: Color.nullable(), background: Color.nullable(), role: z.enum(['headline', 'body']).nullable(),
	}),
	z.object({ type: z.literal('shape'), ...Base, h: z.number().positive(), shape: z.enum(['rect', 'ellipse']), fill: Color }),
	// later: { type: 'image', ...Base, h, assetId } for stickers and logos
])
const Crop = z.object({ zoom: z.number().min(1).max(3), cx: z.number().min(0).max(1), cy: z.number().min(0).max(1) })
const Slide = z.object({ id: Id, frame: z.object({ timeMs: z.number().int().min(0), crop: Crop }), layers: z.array(Layer).max(30) }) // back to front
const CarouselDoc = z.object({ v: z.literal(1), title: z.string().max(120), aspect: z.enum(['4:5', '1:1', '9:16']), slides: z.array(Slide).min(1).max(20) })
```

Changes from the Phase 1 sketch, and why:

- **Crop is `{ zoom, cx, cy }`, not a box.** The crop names a zoom and a focus point, so it stays valid when the shape changes. A box would need to be recomputed for every shape.
- **No `slide.script` or `transcriptRange`.** The words live in the text layers, and the slide's "what you said" comes from the transcript at `frame.timeMs`. Two copies of the script would drift apart the first time someone edited one.
- **No `caption`.** v1 ends at a download, so there is no post to caption. The publishing workstream adds `caption` and `doc.setCaption`.
- **`role` on text layers** gives "Use this style on every headline", the Script view and an agent ("make every headline shorter") a stable handle without guessing from position.
- **The asset is implied.** A carousel belongs to one conversion, which has one source video, so slides store only `timeMs`.
- **Limits:** 20 slides (Instagram's maximum), 30 layers per slide, 500 characters per text layer, a document of at most 256 KB.

### Operations on the document

```ts
type Op =
	| { op: 'slide.add'; after: SlideId | null; slide: Slide }
	| { op: 'slide.remove'; slideId: SlideId }
	| { op: 'slide.move'; slideId: SlideId; toIndex: number }
	| { op: 'slide.setFrame'; slideId: SlideId; timeMs: number }
	| { op: 'slide.setCrop'; slideId: SlideId; crop: Crop }
	| { op: 'layer.add'; slideId: SlideId; layer: Layer; index?: number }
	| { op: 'layer.update'; slideId: SlideId; layerId: LayerId; patch: Partial<Omit<Layer, 'id' | 'type'>> }
	| { op: 'layer.remove'; slideId: SlideId; layerId: LayerId }
	| { op: 'layer.move'; slideId: SlideId; layerId: LayerId; toIndex: number }
	| { op: 'doc.setAspect'; aspect: Aspect }
	| { op: 'doc.setTitle'; title: string }
```

A pure reducer, `apply(doc, op) → { doc, inverse } | { error }`, lives in `src/lib/carousel-doc.ts`. The client runs it for optimistic updates and the server runs it as the authority, so both always agree. Every editor action in the prototype maps to these eleven ops:

| Person does | Ops |
| --- | --- |
| Add, duplicate, delete, drag a slide | `slide.add`, `slide.add` with a copy, `slide.remove`, `slide.move` |
| + on a transcript line | `slide.add` with the line as its headline |
| Scrub, −1s and +1s, click a transcript line | `slide.setFrame` |
| Adjust photo, zoom | `slide.setCrop` |
| Text, Box, Circle, ⌘D on a layer | `layer.add` |
| Move, resize, type, restyle | `layer.update` |
| Use this style on every headline | one batch of `layer.update` |
| Forward, Back, Delete | `layer.move`, `layer.remove` |
| Slide shape, title | `doc.setAspect`, `doc.setTitle` |

### Server operations

Each one lives in `src/server/carousel/carousels.ts`, takes `actor`, parses a zod input, checks ownership through the conversion's brand, and returns `{ ok: true, … } | { ok: false, error }`.

| Operation | Input | Result | Errors |
| --- | --- | --- | --- |
| `createCarousel` | `conversionId`, `aspect?` | `CarouselView` with a one-slide `doc` at revision 1 | `not_found`, `not_ready` |
| `getCarousel` | `carouselId` | `CarouselView` with `doc` and `revision` | `not_found` |
| `listCarousels` | `conversionId?`, `brandId?`, `before?`, `limit` | `CarouselView[]` without `doc`, newest first, and `next` | `not_found` |
| `applyCarouselOps` | `carouselId`, `batchId` (uuid), `baseRevision?`, `ops` (1 to 200) | `{ revision, doc }` | `not_found`, `invalid_op { index, reason }` |
| `undoCarousel` | `carouselId`, `revision?` | `{ revision, doc }` | `not_found`, `nothing_to_undo`, `conflict` |
| `redoCarousel` | `carouselId` | `{ revision, doc }` | `not_found`, `nothing_to_redo`, `conflict` |
| `listCarouselRevisions` | `carouselId`, `before?`, `limit` | `{ revision, actor, opCount, undoes, createdAt }[]` | `not_found` |
| `duplicateCarousel`, `deleteCarousel` | `carouselId` | `CarouselView`, `{ ok: true }` | `not_found` |
| `exportCarousel` | `carouselId`, `revision?` | `ExportView` (status `rendering`) | `not_found` |
| `getExport` | `exportId` | `ExportView` with the zip URL and ordered image URLs once `ready` | `not_found` |
| `getFrame` (later, for agents) | `conversionId`, `timeMs` | A JPEG, from cache or extracted by the ffmpeg container | `not_found`, `out_of_range` |
| `previewSlide` (later, for agents) | `carouselId`, `slideId`, `revision?` | A rendered JPEG, so a vision model can check its own work | `not_found` |

`invalid_op.reason` is one of `slide_not_found`, `layer_not_found`, `last_slide`, `too_many_slides`, `too_many_layers`, `id_taken`, `frame_out_of_range`, `invalid_value`. The UI maps each to copy, such as "A carousel needs at least one slide."

### How a batch is applied

1. Parse the ops with zod. Load the carousel with its `revision`.
2. If `(carousel_id, batch_id)` already exists in `carousel_revision`, return that revision. A retried request applies once.
3. Run the reducer over the ops against the **latest** document. Ops name ids, not positions, so a batch made against an older revision still lands on the right slide. An op whose slide or layer is gone fails the whole batch with `invalid_op`.
4. In one D1 batch, write `doc` and `revision + 1` with `WHERE revision = ?`, and insert the `carousel_revision` row with the ops and their inverse. If another write won the race, go back to step 1. Two writers on one carousel are rare, so a retry loop is enough.
5. Return the new revision and the whole document. A document is small (a 20-slide carousel is about 30 KB), and returning it lets every client resync in one round trip.

Conflicts resolve last write wins, per field. If the agent changes a headline's color while the creator moves it, both changes land.

### Undo and redo

- Undo is per actor. ⌘Z calls `undoCarousel` with no revision, which takes the actor's newest revision that is not undone and applies its stored inverse as a new revision with `undoes` set. History is never rewritten.
- Redo undoes that undo.
- An inverse whose target is gone (the creator undoes a layer change after the agent deleted the slide) fails with `conflict`. The toast says "That slide changed since, so Glendy can't undo it." The undo stack moves past it.
- An agent's batch is one revision. A toast "Glendy changed 3 slides · Undo" calls `undoCarousel` with that exact revision, so the creator can revert the agent without first reverting their own later edits.

### Optimistic UI

The editor holds the document and a queue of unsent batches. A gesture runs the reducer locally, renders at once, and queues its batch with a fresh `batchId`. One batch is in flight at a time.

- **Normal case:** the server answers `revision = base + 1`. Nothing else changes.
- **Someone else edited** (the answer skipped revisions): the client takes the returned document and replays its still-queued batches on top. The canvas updates in place without a reload.
- **Rejected batch:** the client drops it, replays the queue on the server's document, and shows the mapped copy in a small alert under the canvas.
- **Offline or 5xx:** the batch stays queued and retries with the same `batchId`. The save state reads "Saving…", then "Saved", or "Not saved. Retrying." after 10 seconds.
- **Live updates** while an agent works (later): the editor polls `getCarousel` every 3 seconds while the tab is visible and a run is active. A Durable Object per carousel that pushes ops over a WebSocket comes when "Ask Glendy" ships.

### Later: MCP and agentic creation

v1 ships no agent. Because every edit is already an op, adding one later changes no tables and no editor code.

The MCP server and the built-in agent call the same operations through thin adapters. Their tools come from the same zod schemas:

- `get_carousel`, `list_carousels`, `create_carousel`, `undo_carousel`, `redo_carousel`, `export_carousel`, `get_export`, `preview_slide`, `get_frame`.
- `edit_carousel` takes a batch of ops, for atomic multi-step edits such as "restyle every headline".
- One tool per op variant (`set_slide_frame`, `add_slide`, `update_layer`, …), generated from the `Op` union. Each one sends a one-op batch. Small tools are easier for a model to call correctly, and the generated list never drifts from the union.

`get_carousel` for agents adds two derived fields per slide: `said` (the transcript text at the frame) and `frameUrl`. An agent can then reason about "the slide where I talk about users" without loading the transcript itself.

Actors widen from `{ userId }` to `{ userId, via: 'web' | 'agent' | 'mcp', runId? }`. The operation checks ownership with `userId` alone. The revision log records `via` and `runId`, so the editor can show who made each change.

**The model.** Agentic creation and editing use Claude Sonnet 5.5 (`claude-sonnet-5-5`) through Cloudflare AI Gateway, called with TanStack AI (`@tanstack/ai` and `@tanstack/ai-anthropic`, which lists `claude-sonnet-5-5`). The Anthropic adapter takes the gateway's Anthropic endpoint as `baseURL`, so the gateway adds caching, logs and spend limits with no code of its own. The model gets the ops as tools, or `edit_carousel` alone for a whole draft.

**Writing a first draft** becomes one agent run against an empty carousel. It reads the transcript segments and the storyboard sheets, then sends one `edit_carousel` batch of `slide.add` ops: slide 1 the hook, the last slide an optional call to action, each `timeMs` inside the segment where the creator says that line. The run is one revision, so one Undo removes the whole draft.

## Data model

### One JSON document per carousel, plus an edit log

Thomas cares most about this part. Four shapes were compared:

| Shape | Good | Bad |
| --- | --- | --- |
| **A. Rows per slide and layer** (`carousel_slide`, `slide_layer`) | SQL can query single layers | Every op touches several rows, a reorder rewrites positions, layer types need nullable columns or JSON anyway, undo needs inverses per row. Yorby built this and has no undo or conflict handling |
| **B. JSON document in D1, append-only op log** | One row read and one guarded write per batch, atomic with the log row, cheap undo and attribution | No SQL into slides |
| **C. JSON document in R2, pointer in D1** | Huge documents | Two stores to keep consistent, slower reads. Documents are small |
| **D. A Durable Object per carousel** | Live multiplayer, writes ordered for free | More infrastructure, a second source of truth |

**B** is the choice. Nothing needs SQL into a slide: no query asks "which carousels use frame 0:08". A whole document is a few tens of KB, far under D1's 2 MB row limit, and every op already names ids. D stays as the upgrade path for live co-editing with the agent. The Durable Object would hold the same document and reducer and write through to the same tables.

```
video_conversion 1──* carousel 1──* carousel_revision
                          1──* carousel_export 1──* carousel_export_image
```

### `carousel`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `conversion_id` | text fk `video_conversion` cascade | |
| `brand_id` | text fk `brand` cascade | Copied from the conversion so lists and ownership checks need no join |
| `created_by_user_id` | text fk `user` | |
| `title` | text | A copy of `doc.title`, written in the same statement, for lists |
| `revision` | int | 1 when created. The optimistic lock |
| `doc` | json | The document |
| `created_at`, `updated_at` | ms | |

Indexes `(conversion_id, created_at)` and `(brand_id, updated_at)`.

### `carousel_revision`

| Column | Type | Notes |
| --- | --- | --- |
| `carousel_id` | text fk `carousel` cascade | |
| `revision` | int | pk `(carousel_id, revision)` |
| `batch_id` | text | The client's uuid. Unique `(carousel_id, batch_id)` makes a retried batch apply once |
| `actor_via` | text fk `actor_via` | `web` in v1. `agent` and `mcp` later |
| `actor_user_id` | text fk `user` | |
| `run_id` | text null | The agent run or MCP session |
| `ops`, `inverse` | json | The batch as sent, and the batch that reverts it |
| `undoes` | int null | The revision this one undoes |
| `created_at` | ms | |

Revision 1 is the new carousel (empty ops). The log explains how the document changed. It does not rebuild old documents. "Restore version from yesterday" would add periodic snapshots later. A long session writes about 0.5 KB per revision, so the log needs no pruning in v1.

### `carousel_export` and `carousel_export_image`

| Table | Columns | Notes |
| --- | --- | --- |
| `carousel_export` | `id`, `carousel_id` fk cascade, `revision`, `aspect`, `status` (`rendering`, `ready`, `failed`), `error_code`, `zip_r2_key`, `created_at`, `finished_at` | Unique `(carousel_id, revision)`: one export per revision |
| `carousel_export_image` | `export_id` fk cascade, `ordinal`, `r2_key`, `width`, `height` | pk `(export_id, ordinal)`. The publishing workstream turns these into `media` rows or posts them directly |

`actor_via` and the export status are lookup tables, as the README requires.

### R2

```
accounts/{accountId}/posts/{postId}/derived/{assetId}/frames/{ms}.jpg   frames extracted for export, hub level (Phase 1 reserved it)
brands/{brandId}/carousels/{carouselId}/exports/{exportId}/{nn}.jpg     exported slides
brands/{brandId}/carousels/{carouselId}/exports/{exportId}.zip          the download
```

Frames are hub data, because a frame depends only on the post's bytes, so a second export of the same moment reuses it. Deleting a carousel deletes its rows and its export files.

## Design language

The editor follows the soft UI from PR #28: pill buttons and segmented controls, `rounded-3xl` panels with `shadow-soft`, `rounded-2xl` thumbnails and canvas, and `zinc-50` behind the canvas so the slide reads as the object. It uses `Button`, `buttonClass()`, `INPUT`, `SELECT`, `TEXTAREA` and `CARD` from `src/components/ui.tsx`. Selection, guides and the frame handle use `brand-500` and `brand-600`. The one filled button per screen is **Export**.

Whimsy goes where the creator waits or wins, once per screen:

| Screen | The moment |
| --- | --- |
| Editor | None. The editor is a tool, and its delight is speed |
| First export | The mascot wiggles. Confetti, once per brand, `motion-safe:` only |
| Empty carousel list | The Phase 1 empty state, unchanged |

Accessibility:

- Every canvas layer is a focusable element with a label ("Text: Ship before you feel ready"). Tab moves between layers, the arrows nudge, and Enter edits.
- Slide thumbnails are buttons with `aria-current`. A reorder announces "Slide 3 moved to position 2" in a live region.
- The frame handle is a slider whose value text includes the spoken line.
- Animation runs only under `motion-safe:`.
- UI text meets AA. Text over a video frame is the creator's choice. The default style (white with a black outline) stays readable on light and dark frames alike, because the outline separates every letter from the photo. A "hard to read" hint is listed as later.

## What Yorby's editor taught

Yorby's `ugc-studio` carousel editor is the closest prior work. Glendy keeps three of its ideas: a chat agent beside the canvas, one shared text-layout module for the editor and the renderer, and a Chromium screenshot for export. Glendy avoids four of its problems:

- **Two write paths.** Yorby's agent tools write to the database directly while the UI goes through tRPC, so validation exists twice. In Glendy, every client goes through `applyCarouselOps`.
- **No undo, no history, last write wins without a check.** Glendy logs every batch with its inverse and guards writes with a revision.
- **Mixed units.** Yorby stores a normalized center, a percent width and a font size in canvas pixels, so the font size changes meaning when the shape changes. Glendy stores every size as a fraction of the slide's width.
- **A table column per style property.** Yorby's text blocks are rows, so a new layer type needs a migration. Glendy's layers are a zod union in one document.

## The prototype

`src/prototype/carousel-editor/` and `src/routes/dev.carousel-editor.tsx` are throwaway. The route throws `notFound()` unless `import.meta.env.DEV`, and the video comes from `scripts/fixtures/talking.mp4`, which Vite serves only in dev. Each frame of that video shows its own second, which makes frame changes easy to see.

- The prototype changes the document only through `applyAll(doc, ops)` with the eleven ops above, including inverses for undo and redo. The **Ops log** button shows the exact batch each gesture sends. That is the claim "a headless client can do what the editor does", made visible.
- The bar at the top has **Start blank** (what **Make a carousel** opens) and **Sample carousel** (six slides a creator might have built).
- Its thumbnails each play their own `<video>`, which is fine on a desktop with one short file. The build uses storyboard cells, as above.
- It leaves out the storyboard filmstrip, the bottom sheet on phones, the live region, rotation and the server. The build replaces all of it. The reducer moves to `src/lib/carousel-doc.ts` with the zod schemas above and gets unit tests.

## Delivery

One job per PR, stacked:

1. This document and the prototype.
2. `src/lib/carousel-doc.ts` (schemas, reducer, inverses) with unit tests. No UI and no tables.
3. Tables, `applyCarouselOps`, `undoCarousel`, `redoCarousel`, `getCarousel`, `listCarousels`, with tests for retries, rebases and conflicts.
4. `createCarousel`, **Make a carousel** on the ready view, and the editor UI on real data, replacing the prototype route.
5. Frame extraction (an ffmpeg container route that cuts several frames per call), the renderer route, `exportCarousel` and the Export sheet with the zip download.
6. Later: MCP adapters, then agentic creation and "Ask Glendy" on Claude Sonnet 5.5.

## Decisions

Thomas answered the first round of questions on 2026-11-16:

1. **Creation is manual in v1.** No model call when a video is prepped and no **Make slides** step. Agentic creation and editing come later.
2. **The model, when agents arrive,** is Claude Sonnet 5.5 through Cloudflare AI Gateway, called with TanStack AI.
3. **Slide count** is up to the creator. The 20-slide limit stays.
4. **The export matches the editor exactly,** so it renders in Browser Rendering, not Satori.
5. **Fonts.** TikTok Sans only. Custom fonts come later.
6. **Default text style.** TikTok Sans, white, black outline, no background.
7. **Download only.** Hosting and publishing are a separate workstream. The main workstream is: make a carousel, then download it.
8. **No cap** on carousels per conversion.
9. **Frames** are not extracted while editing. The editor seeks the source video, and export extracts the exact frames.

## Open question

**Editing on phones.** "Review and quick fixes" means this. On a phone the creator can do everything except precise layout. They can read every slide, change the words, scrub to a new frame, turn a transcript line into a slide, reorder and delete slides, change colors and export. Moving or resizing a layer also works by touch, but at 390px the slide is about 300px wide, so placing a headline exactly or cropping the photo is fiddly. The design treats desktop as the place for that.

If many creators work only on their phones, the build would add phone-first layout tools: bigger handles, pinch to resize, and one bottom-sheet tab per tool (Text, Frame, Photo, Order), as the design canvas's phone artboard sketches. That is about one more PR after step 4. Is review and quick fixes enough for the first release, or should phones get full layout editing from the start?
