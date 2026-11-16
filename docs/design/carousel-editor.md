# Carousel editor

Phase 1 of [video to carousel](video-to-carousel.md) prepares a creator's video: Glendy downloads it, transcribes it, and draws one storyboard frame per second. Phase 2 turns that prepared video into a carousel the creator downloads. Glendy writes a first draft on its own: a short script, with each slide on the video frame from the moment the creator said that line. The editor opens on that draft. The creator edits it by hand on a Canva-style infinite canvas, on desktop or phone: they scrub the video to pick a better frame, add, remove and reorder slides, and restyle each slide. Then they download the slides as JPEGs.

Every edit is a typed operation on one document. The editor, a future MCP server and Glendy's built-in agent all send the same operations. So when agentic editing arrives later, an agent can do anything a person can, and a person can undo anything an agent did.

- Design canvas: [Glendy carousel editor](https://claude.ai/artifact/1FQ2ijP162DediygLCYgi1), screenshots of the prototype at desktop and 390px phone sizes.
- Clickable prototype: `/dev/carousel-editor` in `npm run dev`. It runs on the Phase 1 test video with fixture data and saves nothing. Production answers 404. See "The prototype" below.

## Scope

| | v1 (the next build) | Later |
| --- | --- | --- |
| Draft | Generated from the video when it is prepped (Claude Sonnet 5.5): a script, one frame per line | Options before writing: tone, slide count, hook style |
| Versions | Any number per conversion: **Write another version** and **Duplicate** | Side-by-side compare |
| Slides | Add, duplicate, delete, reorder, per-slide frame, crop and zoom | Slide templates, blank color slides |
| Layers | Text in TikTok Sans with an outline or a pill, rectangles, circles | More fonts and brand fonts, rotation handle, stickers, uploaded images (a logo), lines and arrows |
| Editing | An infinite canvas with every slide on it, pan and zoom, move, resize, snapping, layer order, undo and redo, keyboard shortcuts, "Use this style on every headline", Script view. The same tools on phones | Multi-select, copy and paste between slides, brand kit, contrast warnings, history panel |
| Export | 1080-wide JPEGs at 4:5, 1:1 or 9:16, downloaded as a zip | Video slides, PDF |
| Publish | None. The creator posts the downloaded images | Hosting and carousel publishing (a separate workstream) |
| Agents | Every operation exists headless, with an MCP-ready schema | Agentic editing, MCP server, "Ask Glendy" chat in the editor |

## From a prepared video to a draft

### Generation starts on its own

When a conversion reaches `ready`, the `CONVERT` Workflow's last step calls `generateCarousel` for it. The creator picked a video to get a carousel, so the first thing they see is one. The progress checklist on `/carousels/$conversionId` gains a fifth step, and the page opens the editor when the draft exists:

1. Grabbing the video and its cover
2. Listening for what you said
3. Watching it second by second
4. **Writing your slides** (new)
5. Ready to edit

### How the draft is written

`generateCarousel` starts a `CAROUSEL` Workflow. The Workflow makes one model call and builds the document from the answer. It extracts no frames.

- **Model.** Claude Sonnet 5.5 (`claude-sonnet-5-5`) through Cloudflare AI Gateway, called with TanStack AI (`@tanstack/ai` and `@tanstack/ai-anthropic`, which lists `claude-sonnet-5-5`). The Anthropic adapter takes the gateway's Anthropic endpoint as `baseURL`. The gateway then adds caching, logs and spend limits with no code of Glendy's own.
- **Input.** The transcript segments with their start and end times. Also the storyboard sheets as images, with the rule that maps a cell to a second (Phase 1 already gives a model this mapping).
- **Output, checked by zod.** `{ title, slides: [{ timeMs, headline, body?, placement }] }`, with 4 to 10 slides depending on the video's length. A headline is at most 8 words and a body at most 20. `placement` is `top`, `middle` or `bottom`, picked so the text stays clear of any text already in the frame. Many creators burn captions into their videos (see "Tried on a real video"). Slide 1 is the hook. The last slide may be a call to action. Each `timeMs` falls inside the segment where the creator says that line, on the storyboard cell that shows it best. Glendy snaps it to a frame start (see "Frames" below).
- **Building the document.** Each slide gets `frame: { timeMs, crop: centered, zoom 1 }`, a headline text layer in the default style (white TikTok Sans with a black outline) in the third that `placement` names, and an optional body layer under it. The whole draft is revision 1, written by the `system` actor.
- **Silent videos** still get a draft. The model writes from what it sees in the storyboard, and the "What you said" panels say "No speech here".

### States and failures

`carousel.status` is `generating`, `draft` or `failed`. A draft is the editable state. Export is a separate record, so a carousel never leaves `draft`.

```
generating ─► draft
     └──────► failed ─(retry)─► generating (attempt + 1)
```

- **Generating.** The editor shell is already in place, with skeleton slides on the canvas and a card in front of them. The card shows the mascot bobbing (`motion-safe:` only), "Glendy's writing your slides", and three steps: Reading what you said, Writing a script one line per slide, Picking the frame for each line. Below it: "About a minute. You can leave this page." The page polls `getCarousel` every 2 seconds. Undo, the slide shape, Script and Export are disabled.
- **Failed.** The same shell with a card. The card states the error, offers **Try again** and **Back to your video**, and ends with "Even beans have off days."

| `CarouselError` | Shown as |
| --- | --- |
| `script_failed` | Glendy couldn't write a script for this video. Your video is still prepped, so trying again takes about a minute. |
| `not_ready` | This video isn't prepped yet. Glendy writes slides as soon as it is. |
| `unknown` | Something went wrong on Glendy's side. Try again. |

### Frames: the video in the editor, extracted only on export

A slide stores a time (`frame.timeMs`), never an image. The editor shows that time from the source video itself, and Glendy extracts a full-size JPEG only when the creator exports.

- **Slides on the canvas.** Each slide on screen is a paused `<video>` of the source file from `/api/conversions/$conversionId/assets/$assetId`, seeked to the slide's `timeMs`, with the layers drawn on top. That route already answers Range requests, so the browser seeks without downloading the whole file. Scrubbing moves the current slide's video. Only slides inside the viewport render, so a 20-slide carousel at normal zoom keeps 3 to 5 videos alive. A slide smaller than 160px on screen (zoomed far out) shows its storyboard cell instead.
- **Script view and export preview.** Each thumbnail shows the storyboard cell for its second. The cells exist from Phase 1 and are small. A thumbnail can be up to half a second off the exact frame, which a small tile hides.
- **Export.** `exportCarousel` asks the ffmpeg container for every slide's exact frame in one call, then renders the slides (see "Export and download" below).
- **Same frame on both sides.** A browser seek and an ffmpeg seek can land one frame apart. Glendy snaps `timeMs` to the start of a video frame when it saves (Phase 1's probe gives the frame rate), so both show the same frame.

### Routes and versions

- `/carousels` lists conversions as today. A conversion with carousels shows the first slide of the newest one as its cover and "3 carousels" in its detail line.
- `/carousels/$conversionId` shows progress until the first carousel is a draft, then redirects to the newest carousel. The Phase 1 ready view (video, transcript, storyboard) stays reachable as **Source** from the editor's title menu.
- `/carousels/$conversionId/$carouselId` is the editor.
- The title menu lists the conversion's other carousels, **Write another version** and **Duplicate**. **Write another version** asks for optional guidance ("shorter", "for founders") and calls `generateCarousel` again. It never downloads or transcribes again. There is no cap on versions.

## The editor

### Layout: an infinite canvas

Like Canva, the editor is one surface that holds every slide, in a row in carousel order. The creator pans and zooms around it instead of switching between a strip and a single slide.

```
┌───────────────────────────────────────────────────────────────────────────────────────┐
│ ← Video to carousel   A week in the Bay   Saved      Undo Redo  [4:5|1:1|9:16] Script Export │
├────────────────────────────────────────────────────────────────────┬─────────────────┤
│               ( Text  Box  Circle │ Adjust photo  ? )               │ Slide 1          │
│  Slide 1 · 0:02     ← → ⧉ ×           Slide 2 · 0:05      Slide 3   │ What you said    │
│  ┌───────────────────────┐            ┌──────────────┐    ┌─────    │ around here      │
│  │                       │            │              │    │         │  0:00 I spent…   │
│  │   the current slide   │            │  next slide  │    │         │ Zoom photo ──●── │
│  │   (editable)          │            │              │    │         │ Duplicate Delete │
│  └───────────────────────┘            └──────────────┘    └─────    │                  │
│                                              [ − 104% + Fit ]       │ Layers on slide 1│
│  ┌ Frame for slide 1 · 0:02                          −1s  +1s ┐     │  Text · I spent… │
│  │ [I spent…▮][Here are three…][One. Ship…][Two…][Three…]      │     │  Photo · 0:02    │
│  └ At 0:02 you said: "I spent a week in the Bay meeting…"      ┘     │                  │
└────────────────────────────────────────────────────────────────────┴─────────────────┘
                         canvas (zinc-50)                                   20rem
```

The editor fills the window below the app bar, and the page never scrolls.

- **Top bar.** Back link, the title as an inline-editable field (`doc.setTitle` on blur), the save state, Undo and Redo, the slide shape as a pill segmented control, the **Script** toggle, and **Export** as the one primary button.
- **Tools, above the canvas.** A pill toolbar: Text, Box, Circle, **Adjust photo**, and `?` for shortcuts. Tools act on the current slide.
- **The canvas.** Every slide in a row, each with a header ("Slide 3 · 0:08"). The **current slide** has a soft `brand-500` ring and is the one whose layers are live. Its header carries Move left, Move right, Duplicate and Delete. Clicking any other slide makes it current. **Add slide**, a dashed tile, ends the row. A new slide takes the current slide's frame and a headline that says "Your words here".
- **Zoom.** A pill in the canvas's corner: −, the zoom level, + and **Fit**. Fit sizes the current slide to the canvas and centers it. The editor opens fitted to slide 1, with slide 2 peeking in from the side, so the row is obvious.
- **Frame timeline, under the canvas.** This is where the current slide's frame changes. See the next section.
- **Inspector, right.** With nothing selected it shows the **slide panel**: what was said around this frame, photo zoom, Duplicate and Delete. With a layer selected it shows the **layer panel** (below). Both end with the slide's layer list, front to back, with the photo at the bottom.

### Pick a frame: the timeline

Thomas asked for a per-slide scrubber with the transcript alongside. Glendy shows the whole source video as one horizontal track, because a timeline answers two questions at once. It shows where this slide sits, and it shows how the whole carousel maps onto the video.

- **The track** is the video's length. Transcript segments sit on it as soft blocks with their text. The block under the handle turns `brand-100`.
- **Markers** show every other slide's frame as a numbered circle. Clicking a marker selects that slide.
- **The handle** is this slide's frame. Dragging it plays the source `<video>` live inside the canvas, with the slide's layers on top, so the creator sees the real result while scrubbing. Releasing sends one `slide.setFrame`, and the video stays paused on that frame.
- **Under the track:** "At 0:08 you said: 'One. Ship before you feel ready.'"
- **Long videos.** The track shows a window of up to 30 seconds around the handle, so each line is wide enough to read, and the window moves with the handle. A thin overview bar above it shows the whole video, the window and every slide's marker. A click on the overview jumps the window there. Videos of 30 seconds or less show whole, as in the prototype.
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

- **Pan.** Scroll with a mouse wheel or trackpad, or drag the background. On a slide, a drag that starts off any layer also pans. On a phone, drag with one finger.
- **Zoom.** ⌘ or Ctrl and scroll, a trackpad pinch, or a two-finger pinch on a phone, from 15% to 400%, centered on the pointer or between the fingers. The zoom pill does the same in steps of 25%.
- **Follow.** Picking a slide that is off screen (from a timeline marker or Page Down) pans it into view. A slide already on screen stays where it is, so the canvas never jumps under the pointer.
- Click selects. Drag moves. A right-edge handle sets a text box's width, so the text rewraps. A corner handle scales a text layer (box and font size together) or a shape.
- A click or tap on text that is already selected, a double-click, or Enter edits the text in place. Esc or a click outside commits it as one `layer.update`.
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
| ⌥← and ⌥→ | Move the slide left or right |
| Scroll, or drag the background | Pan the canvas |
| ⌘ and scroll, or pinch | Zoom the canvas |
| ← and → on the frame handle | Frame 1 second earlier or later (Shift: 0.1 second) |
| Esc | Deselect, leave crop mode, close a sheet |

### Phones (390px)

Phones get the whole editor, on the same infinite canvas.

- **Top bar** in two rows: back, title, Undo, Redo and Export on the first, then the slide shape and Script.
- **The canvas** fills the rest of the screen and opens with the current slide fitted to the width (about 340px at 390px). One finger pans and two fingers pinch to zoom, so the creator can zoom into a headline to place it exactly.
- **A tool bar along the bottom:** Text, Box, Circle, Photo (crop mode), Frame and Edit. Text, Box and Circle add a layer and open the Edit sheet.
- **Sheets.** Frame and Edit open a sheet above the tool bar, up to 38% of the screen. Frame holds the timeline. Edit holds the inspector: the layer panel when a layer is selected, the slide panel otherwise. While a sheet is open, the canvas refits to the space above it, so the slide being edited stays in view. Tapping the same tool again closes the sheet.
- Every gesture is touch-sized: the slide header buttons, the resize handles and the timeline handle. Shortcuts and the `?` button are hidden.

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

The canvas, the Script view thumbnails, the export preview and the exported JPEG all come from one slide component that draws a document slide at any width. Geometry is stored as fractions of the slide, and text size is a fraction of the slide's width, so a 160px thumbnail and a 1080px export are the same picture. Export loads that component on a render-only route and screenshots it with Cloudflare Browser Rendering, one browser session per export for all slides. Browser Rendering is headless Chrome, the same engine that draws the editor, so outlines, pills that wrap across lines and line breaks come out as the creator saw them. TikTok Sans is a bundled `woff2` file that the editor and the renderer both load, so neither falls back to another font.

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
| Add, duplicate, delete, move a slide | `slide.add`, `slide.add` with a copy, `slide.remove`, `slide.move` |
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
| `generateCarousel` | `conversionId`, `guidance?`, `aspect?`, or `carouselId` to retry a failed one | `CarouselView` (status `generating`) | `not_found`, `not_ready` |
| `getCarousel` | `carouselId` | `CarouselView` with `doc` and `revision` | `not_found` |
| `listCarousels` | `conversionId?`, `brandId?`, `before?`, `limit` | `CarouselView[]` without `doc`, newest first, and `next` | `not_found` |
| `applyCarouselOps` | `carouselId`, `batchId` (uuid), `baseRevision?`, `ops` (1 to 200) | `{ revision, doc }` | `not_found`, `not_draft`, `invalid_op { index, reason }` |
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

### Later: MCP and agentic editing

v1 has one model call, the draft, and no agent. Because every edit is already an op, adding an agent later changes no tables and no editor code.

The MCP server and the built-in agent call the same operations through thin adapters. Their tools come from the same zod schemas:

- `get_carousel`, `list_carousels`, `generate_carousel`, `undo_carousel`, `redo_carousel`, `export_carousel`, `get_export`, `preview_slide`, `get_frame`.
- `edit_carousel` takes a batch of ops, for atomic multi-step edits such as "restyle every headline".
- One tool per op variant (`set_slide_frame`, `add_slide`, `update_layer`, …), generated from the `Op` union. Each one sends a one-op batch. Small tools are easier for a model to call correctly, and the generated list never drifts from the union.

`get_carousel` for agents adds two derived fields per slide: `said` (the transcript text at the frame) and `frameUrl`. An agent can then reason about "the slide where I talk about users" without loading the transcript itself.

Actors widen from `{ userId }` to `{ userId, via: 'web' | 'agent' | 'mcp', runId? }`. The operation checks ownership with `userId` alone. The revision log records `via` and `runId`, so the editor can show who made each change.

**The model.** Agentic editing uses the same stack as the draft: Claude Sonnet 5.5 through Cloudflare AI Gateway, called with TanStack AI. The model gets the ops as tools. Each run is one revision, so one Undo removes everything it did.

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
| `actor_via` | text fk `actor_via` | `web` and `system` (the draft) in v1. `agent` and `mcp` later |
| `actor_user_id` | text fk `user` | |
| `run_id` | text null | The agent run or MCP session |
| `ops`, `inverse` | json | The batch as sent, and the batch that reverts it |
| `undoes` | int null | The revision this one undoes |
| `created_at` | ms | |

Revision 1 is the generated draft (`system`, empty ops). The log explains how the document changed. It does not rebuild old documents. "Restore version from yesterday" would add periodic snapshots later. A long session writes about 0.5 KB per revision, so the log needs no pruning in v1.

### `carousel_export` and `carousel_export_image`

| Table | Columns | Notes |
| --- | --- | --- |
| `carousel_export` | `id`, `carousel_id` fk cascade, `revision`, `aspect`, `status` (`rendering`, `ready`, `failed`), `error_code`, `zip_r2_key`, `created_at`, `finished_at` | Unique `(carousel_id, revision)`: one export per revision |
| `carousel_export_image` | `export_id` fk cascade, `ordinal`, `r2_key`, `width`, `height` | pk `(export_id, ordinal)`. The publishing workstream turns these into `media` rows or posts them directly |

`carousel_status`, `actor_via` and the export status are lookup tables, as the README requires.

### R2

```
accounts/{accountId}/posts/{postId}/derived/{assetId}/frames/{ms}.jpg   frames extracted for export, hub level (Phase 1 reserved it)
brands/{brandId}/carousels/{carouselId}/exports/{exportId}/{nn}.jpg     exported slides
brands/{brandId}/carousels/{carouselId}/exports/{exportId}.zip          the download
```

Frames are hub data, because a frame depends only on the post's bytes, so a second export of the same moment reuses it. Deleting a carousel deletes its rows and its export files.

## Tried on a real video

On 2026-11-16 the prototype opened a real conversion: an Instagram Reel from @youraveragetechbro, 2:56 long, run through Phase 1 in local dev. The steps were the real Graph API download, the ffmpeg container and Whisper, about 80 seconds in total, with 60 transcript lines. `/dev/carousel-editor?conversion=<id>` loads a ready conversion of the signed-in user. It builds a stand-in draft of one slide per transcript line, spread through the video, in place of the model call.

What worked unchanged:
- The canvas played the real file through the existing asset route.
- Each slide sat on its own moment.
- Scrubbing slide 1 to 2:20 moved the video there and logged one `slide.setFrame`.
- "Use this style on every headline" restyled every slide in one step.
- The phone layout played the same video.

What the real video changed in the design:

1. **The timeline must window long videos.** At 2:56 with 60 lines, every transcript block is a few pixels wide and shows no words. On a phone the whole track reads as one blank pill. The fix is the 30-second window with an overview bar, in "Pick a frame".
2. **Creators burn captions into their videos.** This Reel has its own subtitles ("I merge code") and a title card at the top. A headline in the lower third lands on them. The draft now places each headline clear of on-frame text. **Adjust photo** zoom can also crop a caption band out.
3. **Whisper lines are fragments, not slide lines.** One line ends mid-thought ("…which sounds crazy, but by following"). The model has to merge and rewrite lines into headlines of at most 8 words. A raw line at the default size wraps to five lines and covers the face.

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
- The bar at the top switches between Writing slides, Couldn't write slides, Editor and Export.
- At 1024px and wider it docks the timeline and the inspector. Narrower, it shows the phone tool bar and sheets.
- `?conversion=<id>` opens a ready conversion of the signed-in user instead of the fixture, with a stand-in draft (see "Tried on a real video"). It assumes a vertical video.
- It leaves out the storyboard filmstrip, the 30-second timeline window, the storyboard cells for far-zoomed slides, the live region, rotation and the server. The build replaces all of it. The reducer moves to `src/lib/carousel-doc.ts` with the zod schemas above and gets unit tests.

## Delivery

One job per PR, stacked:

1. This document and the prototype.
2. `src/lib/carousel-doc.ts` (schemas, reducer, inverses) with unit tests. No UI and no tables.
3. Tables, `applyCarouselOps`, `undoCarousel`, `redoCarousel`, `getCarousel`, `listCarousels`, with tests for retries, rebases and conflicts.
4. The `CAROUSEL` Workflow and `generateCarousel` on Claude Sonnet 5.5 through AI Gateway, plus the fifth progress step.
5. The editor UI on real data: the infinite canvas, the inspector and the timeline on desktop, the tool bar and sheets on phones. It replaces the prototype route.
6. Frame extraction (an ffmpeg container route that cuts several frames per call), the renderer route, `exportCarousel` and the Export sheet with the zip download.
7. Later: MCP adapters, then agentic editing and "Ask Glendy".

## Decisions

Thomas answered two rounds of questions on 2026-11-16. Where the second round changed the first, the second wins.

1. **Glendy generates the first carousel** from the selected video, automatically when it is prepped. The creator then edits by hand. Agentic editing comes later.
2. **The model** is Claude Sonnet 5.5 through Cloudflare AI Gateway, called with TanStack AI.
3. **The export matches the editor exactly,** so it renders in Browser Rendering, not Satori.
4. **Fonts.** TikTok Sans only. Custom fonts come later.
5. **Default text style.** TikTok Sans, white, black outline, no background.
6. **Download only.** Hosting and publishing are a separate workstream.
7. **No cap** on versions per conversion.
8. **Frames** are not extracted while editing. The editor seeks the source video, and export extracts the exact frames.
9. **Phones get full editing,** on a Canva-style infinite canvas that desktop shares.

Defaults chosen in the design without Thomas, easy to change:

- The draft has 4 to 10 slides, chosen by the model from the video's length.
- The draft starts on its own when the video is prepped, not from a button.
