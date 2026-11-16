# Carousel editor

Phase 1 of [video to carousel](video-to-carousel.md) prepares a creator's video: Glendy downloads it, transcribes it, and draws one storyboard frame per second. Phase 2 turns that prepared video into a carousel. Glendy writes a short script, gives each slide the video frame from the moment the creator said that line, and opens an editor. In the editor the creator scrubs the source video to pick a better frame, adds, removes and reorders slides, and edits each slide in a Canva-like way.

Every edit is a typed operation on one document. The editor, a future MCP server and Glendy's built-in agent all send the same operations, so an agent can do anything a person can, and a person can undo anything an agent did.

- Design canvas: [Glendy carousel editor](https://claude.ai/artifact/1FQ2ijP162DediygLCYgi1) (desktop and 390px phone).
- Clickable prototype: `/dev/carousel-editor` in `npm run dev`. It runs on the Phase 1 test video with fixture data and saves nothing. Production answers 404. See "The prototype" below.

## Scope

| | v1 (the next build) | Later |
| --- | --- | --- |
| Draft | Auto-generated when the conversion is ready: script, one frame per line | Options before writing: tone, slide count, hook style |
| Versions | Several carousels per conversion, "Write another version" with optional guidance | Side-by-side compare |
| Slides | Add, duplicate, delete, reorder, per-slide frame, crop and zoom | Slide templates, blank color slides |
| Layers | Text with pill background, rectangles, circles | Rotation handle, stickers, uploaded images (a logo), lines and arrows |
| Editing | Move, resize, snapping, layer order, undo and redo, keyboard shortcuts, "Use this style on every headline", Script view | Multi-select, copy and paste between slides, brand kit, contrast warnings, history panel |
| Export | 1080-wide JPEGs at 4:5, 1:1 or 9:16, a zip, and media rows ready for Publish | Video slides, PDF |
| Publish | Hands the exported images to `/publish` | Carousel publishing itself (a separate project) |
| Agents | Every operation exists headless, with an MCP-ready schema | MCP server, "Ask Glendy" chat in the editor |

## From a prepared video to a draft

### Generation starts on its own

When a conversion reaches `ready`, the `CONVERT` Workflow's last step calls `generateCarousel` for it. The creator picked a video to get a carousel, so an extra **Make slides** click would only add a wait. The progress checklist on `/carousels/$conversionId` gains a fifth step, and the page opens the editor when the draft exists:

1. Grabbing the video and its cover
2. Listening for what you said
3. Watching it second by second
4. **Writing your slides** (new)
5. Ready to edit

Open question 1 asks whether Thomas wants this automatic or behind a button. The script call costs money on every conversion.

### How the draft is written

`generateCarousel` starts a `CAROUSEL` Workflow. It makes one model call and builds the document from the answer. It extracts no frames up front.

- **Input:** the transcript segments with their start and end times, and the storyboard sheets as images with the rule that maps a cell to a second (Phase 1 already gives a model this mapping).
- **Output, zod-checked:** `{ title, caption, slides: [{ timeMs, headline, body? }] }`, 4 to 10 slides. Slide 1 is the hook. The last slide may be a call to action. Each `timeMs` falls inside the segment where the creator says that line, on the storyboard cell that shows it best. Glendy rounds it to 100 ms.
- **Building the document:** each slide gets `frame: { timeMs, crop: centered, zoom 1 }`, a headline text layer in the default style (dark text on a white pill, lower third), and an optional body layer. The post caption goes in `doc.caption`.
- **Silent videos** still get a draft. The model writes from what it sees in the storyboard, and "What you said" panels say "No speech here".

Frames load lazily, so the draft is ready the moment the script is. A slide shows its storyboard cell, a 1-second thumbnail that already exists, until the full-size frame arrives from `getFrame`. The editor never waits for frame extraction.

### States and failures

`carousel.status` is `generating`, `draft` or `failed`. A draft is the editable state. Export is a separate record, so a carousel never leaves `draft`.

```
generating ─► draft
     └──────► failed ─(retry)─► generating (attempt + 1)
```

- **Generating:** the editor shell is already in place, with skeleton slides and a card in the canvas area. The card shows the mascot bobbing (`motion-safe:` only), "Glendy's writing your slides", and three steps: Reading what you said, Writing a script one line per slide, Picking the frame for each line. Below it: "About a minute. You can leave this page." The page polls `getCarousel` every 2 seconds. Undo, the slide shape, Script and Export are disabled.
- **Failed:** the same shell with a card. The card states the error, offers **Try again** and **Back to your video**, and ends with "Even beans have off days."

| `CarouselError` | Shown as |
| --- | --- |
| `script_failed` | Glendy couldn't write a script for this video. Your video is still prepped, so trying again takes about a minute. |
| `not_ready` | This video isn't prepped yet. Glendy writes slides as soon as it is. |
| `unknown` | Something went wrong on Glendy's side. Try again. |

### Routes and versions

- `/carousels` lists conversions as today. A conversion with carousels shows the first slide of the newest one as its cover and "3 versions" in its detail line.
- `/carousels/$conversionId` shows progress until the first carousel is a draft, then redirects to the newest carousel. The Phase 1 ready view (video, transcript, storyboard) stays reachable as **Source** from the editor's title menu.
- `/carousels/$conversionId/$carouselId` is the editor.
- The title menu lists the conversion's other carousels and **Write another version**. That command asks for optional guidance ("shorter", "for founders") and calls `generateCarousel` again. A new version never downloads or transcribes again.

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
- **Slide strip, left.** Numbered thumbnails drawn by the same renderer as the canvas. Drag to reorder, or press ⌥↑ and ⌥↓. Hover or focus shows Duplicate and Delete. **Add slide** sits at the end as a dashed rounded tile. A new slide takes the current slide's frame and a headline that says "Your words here".
- **Canvas, center.** The slide at the largest size that fits, on `zinc-50`, with a floating pill toolbar above it: Text, Box, Circle, **Adjust photo**, and `?` for shortcuts.
- **Frame timeline, under the canvas.** This is where a slide's frame changes. See the next section.
- **Inspector, right.** With nothing selected it shows the **slide panel**: what was said around this frame, photo zoom, Duplicate and Delete. With a layer selected it shows the **layer panel** (below). Both end with the slide's layer list, front to back, with the photo at the bottom.

### Pick a frame: the timeline

Thomas asked for a per-slide scrubber with the transcript alongside. Glendy shows the whole source video as one horizontal track, because a timeline answers two questions at once. It shows where this slide sits, and it shows how the whole carousel maps onto the video.

- **The track** is the video's length. Transcript segments sit on it as soft blocks with their text. The block under the handle turns `brand-100`.
- **Markers** show every other slide's frame as a numbered circle. Clicking a marker selects that slide.
- **The handle** is this slide's frame. Dragging it plays the source `<video>` live inside the canvas, with the slide's layers on top, so the creator sees the real result while scrubbing. Releasing sends one `slide.setFrame`. Then the canvas swaps the video for the extracted JPEG.
- **Under the track:** "At 0:08 you said: 'One. Ship before you feel ready.'"
- **Fine control:** −1s and +1s buttons. On the focused handle, ← and → step 1 second, and with Shift they step 0.1 second.
- **Storyboard filmstrip (build, not in the prototype):** the track's background shows the storyboard cells, one per second. They already exist, so this costs no new media work.
- **From the transcript:** the slide panel lists the lines around the frame. Clicking a line moves the frame into that line, 0.8 second in or to its middle.

The handle is a real `role="slider"` with `aria-valuetext` set to the time and the line, for example "0:08: One. Ship before you feel ready."

### The layer panel

| Section | Controls |
| --- | --- |
| Text | The words (a textarea mirrors the inline edit), font, size in px at 1080 wide, weight (Regular, Bold, Heavy), align (Left, Center, Right), text color, pill behind text (None or a color) |
| Shape | Fill, opacity |
| Style | **Use this style on every headline** (or body). One batch of `layer.update` ops across slides, so one Undo reverts it |
| Order | Forward, Back, Delete |

Colors are six swatches (white, near-black, Cornflower, yellow, pink, green) plus a hex field. They are the creator's content colors, stored in the document. The UI chrome keeps using `brand-*` and `zinc`.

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

## Export and the hand-off to Publish

**Export** opens a sheet. It shows the slides in order, the size ("4:5 · 1080 × 1350 JPEG · best for Instagram and Facebook"), and the post caption from `doc.caption` for a final edit. **Export images** then renders.

| Shape | Size | For |
| --- | --- | --- |
| 4:5 | 1080 × 1350 | Instagram and Facebook feed carousels (default) |
| 1:1 | 1080 × 1080 | Square grids, Facebook |
| 9:16 | 1080 × 1920 | TikTok photo posts, Stories |

The shape belongs to the document (`doc.setAspect`) and not to the export, because it changes the layout the creator approves. When the creator switches to 9:16, the layers keep their relative positions and sizes, and the photo re-covers the slide around the same focus point. Export never reflows anything behind the creator's back.

- `exportCarousel(actor, { carouselId, revision })` renders each slide to a JPEG and saves it as an ordinary `media` row (kind `image`, status `ready`) under the brand. A `carousel_export` row records the order. The same carousel at the same revision exports once, so a double click or a retried call returns the same export.
- When the export finishes, the sheet turns into the success state: "Your first carousel is ready", the mascot wiggling, then **Publish to Instagram**, **Download .zip** and **Keep editing**. The first export a brand makes is the milestone, so it may get a confetti burst (`motion-safe:` only). Later exports say "Your carousel is ready" with no confetti.
- **Publish** opens `/publish?export=<exportId>` with the images preselected in order and the caption filled in. Today `publish_job` posts one `media_id`. Carousel posts need an ordered `publish_job_media` table and per-platform carousel publishers: an Instagram `CAROUSEL` container with child containers, a Facebook multi-photo post, and TikTok photo mode. That work is its own project. This design only fixes the hand-off: an ordered list of `media` ids plus a caption.
- **Download .zip** streams the JPEGs, named `01.jpg` to `NN.jpg`.

### One renderer

The canvas, the strip thumbnails, the export preview and the exported JPEG all come from one slide component that draws a document slide at any width. Geometry is stored as fractions of the slide, and text size is a fraction of the slide's width, so a 160px thumbnail and a 1080px export are the same picture. Export loads that component on a render-only route and screenshots it with Cloudflare Browser Rendering, one browser session per export for all slides. Fonts are bundled `woff2` files that the editor and the renderer both load, so the browser never falls back to a different font. Open question 4 covers the renderer choice.

## Agents and MCP: one operation layer

### The document

A carousel is one JSON document, checked by zod on every write. Geometry is normalized: `x` and `w` are fractions of the slide's width, and `y` is a fraction of its height. Every size (a text box's width, a shape's width and height, the font size) is a fraction of the slide's width, so a circle stays round and text keeps its size when the shape changes.

```ts
const Id = z.string().regex(/^[a-z]{2}_[A-Za-z0-9]{8,}$/) // made by the client, so retries and optimistic UI agree
const Color = z.string().regex(/^#[0-9a-f]{6}$/)
const Font = z.enum(['Inter', 'Poppins', 'Bebas Neue', 'Playfair Display', 'Caveat'])

const Base = { id: Id, x: z.number(), y: z.number(), w: z.number().positive(), rotation: z.number().default(0), opacity: z.number().min(0).max(1) }
const Layer = z.discriminatedUnion('type', [
	z.object({
		type: z.literal('text'), ...Base, // height follows the text
		text: z.string().max(500), font: Font, size: z.number().positive(), weight: z.union([z.literal(400), z.literal(700), z.literal(800)]),
		color: Color, align: z.enum(['left', 'center', 'right']), background: Color.nullable(), role: z.enum(['headline', 'body']).nullable(),
	}),
	z.object({ type: z.literal('shape'), ...Base, h: z.number().positive(), shape: z.enum(['rect', 'ellipse']), fill: Color }),
	// later: { type: 'image', ...Base, h, assetId } for stickers and logos
])
const Crop = z.object({ zoom: z.number().min(1).max(3), cx: z.number().min(0).max(1), cy: z.number().min(0).max(1) })
const Slide = z.object({ id: Id, frame: z.object({ timeMs: z.number().int().min(0), crop: Crop }), layers: z.array(Layer).max(30) }) // back to front
const CarouselDoc = z.object({ v: z.literal(1), title: z.string().max(120), caption: z.string().max(2200), aspect: z.enum(['4:5', '1:1', '9:16']), slides: z.array(Slide).min(1).max(20) })
```

Changes from the Phase 1 sketch, and why:

- **Crop is `{ zoom, cx, cy }`, not a box.** The crop names a zoom and a focus point, so it stays valid when the shape changes. A box would need to be recomputed for every shape.
- **No `slide.script` or `transcriptRange`.** The words live in the text layers, and the slide's "what you said" comes from the transcript at `frame.timeMs`. Two copies of the script would drift apart the first time someone edited one.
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
	| { op: 'doc.setCaption'; caption: string }
```

A pure reducer, `apply(doc, op) → { doc, inverse } | { error }`, lives in `src/lib/carousel-doc.ts`. The client runs it for optimistic updates and the server runs it as the authority, so both always agree. Every editor action in the prototype maps to these twelve ops:

| Person does | Ops |
| --- | --- |
| Add, duplicate, delete, drag a slide | `slide.add`, `slide.add` with a copy, `slide.remove`, `slide.move` |
| Scrub, −1s and +1s, click a transcript line | `slide.setFrame` |
| Adjust photo, zoom | `slide.setCrop` |
| Text, Box, Circle, ⌘D on a layer | `layer.add` |
| Move, resize, type, restyle | `layer.update` |
| Use this style on every headline | one batch of `layer.update` |
| Forward, Back, Delete | `layer.move`, `layer.remove` |
| Slide shape, title, caption | `doc.setAspect`, `doc.setTitle`, `doc.setCaption` |

### Server operations

Each one lives in `src/server/carousel/carousels.ts`, takes `actor`, parses a zod input, checks ownership through the conversion's brand, and returns `{ ok: true, … } | { ok: false, error }`.

| Operation | Input | Result | Errors |
| --- | --- | --- | --- |
| `generateCarousel` | `conversionId`, `guidance?`, `aspect?` | `CarouselView` (status `generating`) | `not_found`, `not_ready` |
| `getCarousel` | `carouselId` | `CarouselView` with `doc` and `revision` | `not_found` |
| `listCarousels` | `conversionId?`, `brandId?`, `before?`, `limit` | `CarouselView[]` without `doc`, newest first, and `next` | `not_found` |
| `applyCarouselOps` | `carouselId`, `batchId` (uuid), `baseRevision?`, `ops` (1 to 200) | `{ revision, doc }` | `not_found`, `not_draft`, `invalid_op { index, reason }` |
| `undoCarousel` | `carouselId`, `revision?` | `{ revision, doc }` | `not_found`, `nothing_to_undo`, `conflict` |
| `redoCarousel` | `carouselId` | `{ revision, doc }` | `not_found`, `nothing_to_redo`, `conflict` |
| `listCarouselRevisions` | `carouselId`, `before?`, `limit` | `{ revision, actor, opCount, undoes, createdAt }[]` | `not_found` |
| `duplicateCarousel`, `deleteCarousel` | `carouselId` | `CarouselView`, `{ ok: true }` | `not_found` |
| `getFrame` | `conversionId`, `timeMs` | A JPEG, from cache or extracted by the ffmpeg container | `not_found`, `out_of_range` |
| `previewSlide` | `carouselId`, `slideId`, `revision?` | A rendered JPEG, so a vision model can check its own work | `not_found` |
| `exportCarousel` | `carouselId`, `revision?` | `ExportView` (status `rendering`) | `not_found`, `not_draft` |
| `getExport` | `exportId` | `ExportView` with ordered `mediaIds` once `ready` | `not_found` |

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
- **Live updates** while an agent works: v1 polls `getCarousel` every 3 seconds while the tab is visible and a run is active. A Durable Object per carousel that pushes ops over a WebSocket comes when "Ask Glendy" ships.

### MCP and the built-in agent

The MCP server and the agent call the same operations through thin adapters. Their tools come from the same zod schemas:

- `get_carousel`, `list_carousels`, `generate_carousel`, `undo_carousel`, `redo_carousel`, `export_carousel`, `get_export`, `preview_slide`, `get_frame`.
- `edit_carousel` takes a batch of ops, for atomic multi-step edits such as "restyle every headline".
- One tool per op variant (`set_slide_frame`, `add_slide`, `update_layer`, …), generated from the `Op` union. Each one sends a one-op batch. Small tools are easier for a model to call correctly, and the generated list never drifts from the union.

`get_carousel` for agents adds two derived fields per slide: `said` (the transcript text at the frame) and `frameUrl`. An agent can then reason about "the slide where I talk about users" without loading the transcript itself.

Actors widen from `{ userId }` to `{ userId, via: 'web' | 'agent' | 'mcp', runId? }`. The operation checks ownership with `userId` alone. The revision log records `via` and `runId`, so the editor can show who made each change.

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
                          1──* carousel_export 1──* carousel_export_image *──1 media
```

### `carousel`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `conversion_id` | text fk `video_conversion` cascade | |
| `brand_id` | text fk `brand` cascade | Copied from the conversion so lists and ownership checks need no join |
| `created_by_user_id` | text fk `user` | |
| `status` | text fk `carousel_status` | `generating`, `draft`, `failed` |
| `attempt` | int | The Workflow instance id is `${id}-${attempt}`, as for conversions |
| `error_code`, `error_detail` | text null | A `CarouselError`, and the provider's message for support |
| `title` | text | A copy of `doc.title`, written in the same statement, for lists |
| `revision` | int | 0 while generating. The optimistic lock |
| `doc` | json null | Null until the first draft |
| `guidance` | text null | What the creator asked for in "Write another version" |
| `model` | text null | The model that wrote the draft |
| `created_at`, `updated_at` | ms | |

Indexes `(conversion_id, created_at)` and `(brand_id, updated_at)`.

### `carousel_revision`

| Column | Type | Notes |
| --- | --- | --- |
| `carousel_id` | text fk `carousel` cascade | |
| `revision` | int | pk `(carousel_id, revision)` |
| `batch_id` | text | The client's uuid. Unique `(carousel_id, batch_id)` makes a retried batch apply once |
| `actor_via` | text fk `actor_via` | `web`, `agent`, `mcp`, `system` (the generator) |
| `actor_user_id` | text fk `user` | |
| `run_id` | text null | The agent run or MCP session |
| `ops`, `inverse` | json | The batch as sent, and the batch that reverts it |
| `undoes` | int null | The revision this one undoes |
| `created_at` | ms | |

Revision 1 is the generated draft (`system`, empty ops). The log explains how the document changed. It does not rebuild old documents. "Restore version from yesterday" would add periodic snapshots later. A long session writes about 0.5 KB per revision, so the log needs no pruning in v1.

### `carousel_export` and `carousel_export_image`

| Table | Columns | Notes |
| --- | --- | --- |
| `carousel_export` | `id`, `carousel_id` fk cascade, `revision`, `aspect`, `status` (`rendering`, `ready`, `failed`), `error_code`, `created_at`, `finished_at` | Unique `(carousel_id, revision)`: one export per revision |
| `carousel_export_image` | `export_id` fk cascade, `ordinal`, `media_id` fk `media` cascade | pk `(export_id, ordinal)`. The images are normal `media` rows, so Publish reads them like uploads |

`carousel_status`, `actor_via` and the export status are lookup tables, as the README requires.

### R2

```
accounts/{accountId}/posts/{postId}/derived/{assetId}/frames/{ms}.jpg   getFrame cache, hub level (Phase 1 reserved it)
brands/{brandId}/media/{mediaId}                                         exported slides, as normal media rows
```

Frames are hub data, because a frame depends only on the post's bytes. The `ms` in a key is a multiple of 100, which bounds the cache to 10 files per second of video. Deleting a carousel deletes its rows, and the export media go with the brand's media rules.

## Design language

The editor follows the soft UI from PR #28: pill buttons and segmented controls, `rounded-3xl` panels with `shadow-soft`, `rounded-2xl` thumbnails and canvas, and `zinc-50` behind the canvas so the slide reads as the object. It uses `Button`, `buttonClass()`, `INPUT`, `SELECT`, `TEXTAREA` and `CARD` from `src/components/ui.tsx`. Selection, guides and the frame handle use `brand-500` and `brand-600`. The one filled button per screen is **Export**.

Whimsy goes where the creator waits or wins, once per screen:

| Screen | The moment |
| --- | --- |
| Writing your slides | The mascot bobs beside the steps |
| Couldn't write slides | "Even beans have off days.", after the error and the fix |
| Editor | None. The editor is a tool, and its delight is speed |
| First export | The mascot wiggles. Confetti, once per brand, `motion-safe:` only |
| Empty carousel list | The Phase 1 empty state, unchanged |

Accessibility:

- Every canvas layer is a focusable element with a label ("Text: Ship before you feel ready"). Tab moves between layers, the arrows nudge, and Enter edits.
- Slide thumbnails are buttons with `aria-current`. A reorder announces "Slide 3 moved to position 2" in a live region.
- The frame handle is a slider whose value text includes the spoken line.
- Animation runs only under `motion-safe:`. The skeleton slides pulse only under `motion-safe:` too.
- UI text meets AA. Text over a video frame is the creator's choice. The default style (dark text on a white pill) passes AA on any frame. A "hard to read" hint is listed as later.

## What Yorby's editor taught

Yorby's `ugc-studio` carousel editor is the closest prior work. Glendy keeps three of its ideas: a chat agent beside the canvas, one shared text-layout module for the editor and the renderer, and a Chromium screenshot for export. Glendy avoids four of its problems:

- **Two write paths.** Yorby's agent tools write to the database directly while the UI goes through tRPC, so validation exists twice. In Glendy, every client goes through `applyCarouselOps`.
- **No undo, no history, last write wins without a check.** Glendy logs every batch with its inverse and guards writes with a revision.
- **Mixed units.** Yorby stores a normalized center, a percent width and a font size in canvas pixels, so the font size changes meaning when the shape changes. Glendy stores every size as a fraction of the slide's width.
- **A table column per style property.** Yorby's text blocks are rows, so a new layer type needs a migration. Glendy's layers are a zod union in one document.

## The prototype

`src/prototype/carousel-editor/` and `src/routes/dev.carousel-editor.tsx` are throwaway. The route throws `notFound()` unless `import.meta.env.DEV`, and the video comes from `scripts/fixtures/talking.mp4`, which Vite serves only in dev. Each frame of that video shows its own second, which makes frame changes easy to see.

- The prototype changes the document only through `applyAll(doc, ops)` with the twelve ops above, including inverses for undo and redo. The **Ops log** button shows the exact batch each gesture sends. That is the claim "a headless client can do what the editor does", made visible.
- The bar at the top switches between Writing slides, Couldn't make slides, Editor and Export.
- It leaves out the storyboard filmstrip, the bottom sheet on phones, the live region, rotation and the server. The build replaces all of it. The reducer moves to `src/lib/carousel-doc.ts` with the zod schemas above and gets unit tests.

## Delivery

One job per PR, stacked:

1. This document and the prototype.
2. `src/lib/carousel-doc.ts` (schemas, reducer, inverses) with unit tests. No UI and no tables.
3. Tables, `applyCarouselOps`, `undoCarousel`, `redoCarousel`, `getCarousel`, `listCarousels`, with tests for retries, rebases and conflicts.
4. The `CAROUSEL` Workflow, `generateCarousel` and `getFrame` (ffmpeg container route `/frame`), plus the fifth progress step.
5. The editor UI on real data, replacing the prototype route.
6. The renderer route, `exportCarousel` and the Export sheet.
7. MCP adapters, and later "Ask Glendy".

## Open questions for Thomas

1. **Write slides automatically?** The design starts the script as soon as a video is prepped, so the creator lands in the editor. That runs a model call on every conversion, even ones nobody opens. The alternative is a **Make slides** button on the ready page.
2. **Which model writes the script?** It needs vision (storyboard sheets) and reliable JSON. Claude through the API is the strongest fit. A Workers AI vision model is cheaper and stays on Cloudflare. This also carries over Phase 1 question 8.
3. **How many slides by default?** The design asks for 4 to 10 and lets the model decide by video length. Do you want a fixed default, such as 7?
4. **Export renderer.** Browser Rendering screenshots of the shared slide component match the editor exactly and handle pills and wrapping. The alternative is Satori in the Worker: cheaper, but it lacks `box-decoration-break`, so pills that wrap across lines render differently. The design picks Browser Rendering.
5. **Fonts.** Five bundled Google Fonts (Inter, Poppins, Bebas Neue, Playfair Display, Caveat). Should TikTok Sans or a brand font be in the first set?
6. **Default text style.** Dark text on a white pill in the lower third, the look of native TikTok text. Or plain white text with a shadow?
7. **Phone editing scope.** Review and quick fixes on phones, full layout on desktop. Is that enough for creators who work only on their phones?
8. **Carousel publishing** is its own project (multi-media jobs plus Instagram, Facebook and TikTok carousel publishers). Should it come right after the editor, or should export with download come first and ship alone?
9. **Versions and limits.** Is there a cap on versions per conversion, given that each costs a model call?
