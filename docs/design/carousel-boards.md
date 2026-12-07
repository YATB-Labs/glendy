# Carousel boards

Today a creator converts one TikTok or Instagram video into one carousel (`video_conversion` → `carousel` with a JSON document), and each carousel has its own chat with Glendy. This design replaces that with **boards**. A board is a brand's workspace: zero or more **sources** (video posts now, uploads later), one chat with Glendy, and many carousels on a freeform infinite canvas.

The creator picks several styles, or describes them in the chat, and Glendy builds many carousel explorations in parallel. The creator tags one, several or all carousels, or single slides, and Glendy edits them. Any slide can get alternate variants, and the creator picks one per position. The creator stitches a final carousel from chosen slides, and can save a carousel as a new style or as inspiration in an existing style.

There is no fixed mapping from a carousel to a style. Style context lives in the chat.

The feature is unreleased (sign-in is closed), so the old carousel data model is replaced instead of migrated. Thomas approved wiping all existing carousel and conversion data.

This document builds on [Video to carousel](video-to-carousel.md) (video processing on the shared post hub), [Carousel editor](carousel-editor.md) (the document, its ops, the editor, export and the draft agent) and [Styles](styles.md).

## Scope

| | In this feature | Later |
| --- | --- | --- |
| Sources | TikTok, Instagram and Facebook video posts; any number per board, including none | Uploaded videos (as hub posts with platform `upload`), PDFs |
| Photos | Frames cut from a source video, edits of a photo (Remove captions), uploaded photos | AI-generated photos, a brand photo library |
| Carousels | Many per board, on an infinite canvas, created by Glendy or stitched by the creator | Copy across boards |
| Slides | Layers only, with photos as `image` layers; alternates per slot | |
| Chat | One per board, with refs to carousels, slides and sources | Queueing a message while Glendy is busy |
| Styles | Picked in the chat; save a carousel as a new style or as inspiration in one | |

## Concepts

- **Board.** A brand's workspace. It owns its sources, photos, carousels, chat and Glendy's work. "Board" is also the word in the UI.
- **Source.** Material Glendy reads: today a hub `post` (a video the creator already posted). Video processing (download, transcript, storyboard) stays on the shared hub `post` and `post_asset`, so a post used by another board is never processed again.
- **Carousel.** An ordered list of **slots**. Each slot holds one or more **slides** (alternates); exactly one is selected. The carousel the creator sees and exports is each slot's selected slide, in slot order.
- **Slide.** Layers only, back to front. A full-bleed background photo is an `image` layer like any other.
- **Turn.** Glendy's answer to one creator message. A turn can start **tasks**, parallel workers that each create a carousel, edit one, or vary a slide.

## Slides are layers only

`Slide.photo` (one background photo with a crop) goes away. A new `image` layer takes its place:

```ts
export const ImageLayer = z.strictObject({ type: z.literal('image'), ...base, h: z.number().positive(), photoId: Id, crop: Crop })
```

- A full-bleed background is an image layer at `x: 0, y: 0, w: 1` with `h` equal to the slide's height over its width.
- HTML layers keep `<img src="photo:ph_…">`.
- The direction is Canva-like: Glendy draws decorative elements in code, and photos are elements, from a video frame, an upload, or later an AI-generated image.
- The editor's photo controls (Use this moment, Adjust photo, Remove captions) act on the slide's photo: its backmost image layer. Use this moment on a slide with no image layer adds a full-bleed one at the back. `slide.setPhoto` and `slide.setCrop` become layer ops: `layer.add` with an image layer, and `layer.update` with `photoId` or `crop`.
- The video moment a photo shows stays on its `photo` row, not in the layer. The editor reads it with the board's photos.

## Data model (D1)

Every enumeration is a lookup table, as today, so adding a value is an `INSERT`.

### `board`

| Column | Notes |
| --- | --- |
| `id` | The client may supply a uuid. Create is insert-or-ignore followed by an ownership check, so a retried create is idempotent. |
| `brand_id` | FK `brand`, on delete cascade |
| `created_by_user_id` | |
| `title` | Default `''` |
| `created_at`, `updated_at` | |

Index `(brand_id, updated_at)`.

### `board_source`

| Column | Notes |
| --- | --- |
| `id` | |
| `board_id` | FK `board`, cascade |
| `kind` | FK lookup `source_kind`: `post` for now |
| `post_id` | FK `post`, cascade. Nullable; set when `kind = 'post'`. |
| `added_by_user_id` | |
| `created_at` | |

Partial unique `(board_id, post_id) WHERE post_id IS NOT NULL`. Index `(post_id)`.

There is no status column. Readiness is derived from `post.process_status` and from `blockReason(post.media_type, duration)` in `src/lib/carousel.ts`, which `listConvertiblePosts` already uses to block a carousel, a photo or a video that is too long.

### `photo`

Replaces `carousel_photo`. Photos belong to the board; boards never share them.

| Column | Notes |
| --- | --- |
| `id` | |
| `board_id` | FK `board`, cascade |
| `brand_id` | FK `brand`, cascade |
| `origin` | FK lookup `photo_origin`: `frame`, `edit`, `upload` (a file the creator uploaded, with no source or moment, its bytes at a key ending in its type); `generated` later |
| `source_id` | FK `board_source`, set null |
| `asset_id` | FK `post_asset`, set null |
| `time_ms`, `from_photo_id`, `edit`, `width`, `height` | As on `carousel_photo` today |
| `r2_key` | Unique |
| `created_at` | |

Partial unique `(board_id, asset_id, time_ms) WHERE origin = 'frame'`, so a moment is cut once per board.

### `carousel`

| Column | Notes |
| --- | --- |
| `id` | |
| `board_id` | FK `board`, cascade |
| `brand_id` | FK `brand`, cascade |
| `created_by_user_id` | |
| `title`, `aspect` | |
| `plan` | JSON: the look tokens, so later variants match |
| `board_x`, `board_y` | Real, nullable. Null means auto-place on the canvas. |
| `revision` | Optimistic lock. Every write is `WHERE revision = ?`. |
| `created_at`, `updated_at` | |

The end state has no `doc`, `status`, `attempt`, `model`, `progress` or `error` column. Generation state lives on slides and on Glendy's tasks.

### `carousel_slot`

| Column | Notes |
| --- | --- |
| `carousel_id`, `id` | Primary key `(carousel_id, id)` |
| `position` | Real, fractional, so a move rewrites one row |
| `created_at` | |

### `carousel_slide`

| Column | Notes |
| --- | --- |
| `id` | Global primary key. A copy always mints new ids. (`duplicateCarousel` today copies the document with the same slide ids, `src/server/carousel/carousels.ts`.) |
| `carousel_id` | FK `carousel`, cascade |
| `slot_id` | FK `(carousel_id, slot_id)` → `carousel_slot`, cascade |
| `content` | JSON: the slide's layers |
| `selected` | Boolean |
| `status` | `generating`, `ready`, `failed` |
| `building` | JSON: the live preview while Glendy writes the slide. Replaces `carousel.progress`. |
| `task_id` | Nullable: the Glendy task writing it |
| `created_at`, `updated_at` | |

Unique `(carousel_id, id)`, which the composite foreign key from `photo_edit` needs. Partial unique `(carousel_id, slot_id) WHERE selected = 1`.

### `carousel_revision`

As today (`ops`, `inverse`, `batch_id` unique per carousel, `undoes`), plus `task_id`. `actor_via` gains `agent`.

### `photo_edit`

As today, except `slide_id` becomes a foreign key: `(carousel_id, slide_id)` → `carousel_slide`, cascade. Today it is plain text. The result is a photo with origin `edit`. It replaces the source photo on the slide's photo layer, only while that layer still shows the source photo. An edit targets the slide's photo, so `photo_edit` has no layer column. If photo uploads (PR 12) need edits of other image layers, that PR adds `layer_id` and moves the one-working-edit index from the slide to the layer.

### `carousel_export` and `carousel_export_image`

Recreated with the same columns.

### `chat_message`

One chat per board.

| Column | Notes |
| --- | --- |
| `id` | The client's uuid for user messages, so a double send inserts once |
| `board_id` | FK `board`, cascade |
| `seq` | Unique `(board_id, seq)` |
| `role` | FK `message_role` |
| `content` | JSON: `StoredModelMessage[]`, with images as R2 keys, as today |
| `refs` | JSON, nullable: `{ carouselIds, slideIds, sourceIds }` |
| `turn_id` | Nullable |
| `created_at` | |

### `glendy_turn`

One per user message.

| Column | Notes |
| --- | --- |
| `id` | |
| `board_id` | FK `board`, cascade |
| `trigger_message_id` | Unique, FK `chat_message`, cascade |
| `status` | `queued`, `waiting_for_sources`, `running`, `done`, `failed` |
| `attempt` | The Workflow instance id is `${id}-${attempt}`, started once, as today |
| `live` | JSON: the reply in flight, or each source's processing while the turn waits |
| `error_code`, `error_detail` | |
| `created_at`, `finished_at` | |

Partial unique: one active turn per board. A second send while one is active returns `{ ok: false, error: 'busy' }`.

### `glendy_task`

One per parallel worker.

| Column | Notes |
| --- | --- |
| `id` | Derived from `(turn_id, key)`, as is its carousel's, so a rerun step converges on the same rows. Tool call ids can repeat across turns, so `key` alone is not enough. |
| `turn_id` | FK `glendy_turn`, cascade |
| `board_id` | FK `board`, cascade |
| `kind` | FK lookup `glendy_task_kind`: `create`, `edit`, `vary` |
| `key` | The model's tool call id. Unique per turn, so a retried turn never doubles work. |
| `carousel_id` | FK `carousel`, set null: the carousel the task works on. A `create` task saves its carousel with the task, `generating`. PR 7 and PR 8 add `slot_id` and `slide_id` with the tasks that need them. |
| `input` | JSON, a zod schema per kind. PR 5's `create`: `{ brief, style, aspect }` |
| `status` | FK lookup `glendy_task_status`: `queued` (over the per-turn cap), `running`, `done`, `failed` |
| `attempt` | The carousel's attempt; the `CAROUSEL` Workflow instance is `${carousel_id}-${attempt}`. A failed task runs again on its own under the next attempt. |
| `live` | JSON: the task's reply in flight |
| `error_code`, `error_detail` | |
| `created_at`, `finished_at` | |

A turn ends once its tasks have. A turn that fails before it starts a task fails; once it has started one, it ends `done`, and the tasks that never got to draft (queued, or started but not begun) fail with their carousels, each retryable on its own. Retry never doubles work. Deleting a carousel stops its running tasks; deleting a board stops its turn.

### `glendy_task_message`

`task_id` (FK `glendy_task`, cascade), `seq`, `role`, `content` JSON. Unique `(task_id, seq)`. A task reuses today's crash-safe loop of one model turn per Workflow step, which already reads its history from D1.

### `carousel_style_image.source_carousel_id`

FK `carousel`, on delete set null. Added with `ADD COLUMN`, not a table rebuild.

### Deleted

`video_conversion` (and its unique `(brand_id, post_id)`), `conversion_status`, `carousel_photo`, `carousel_conversation`, `carousel_message`, the `carousel` columns `doc`, `status`, `attempt`, `model`, `progress` and `error`, `carousel_status` once unused, and the `CONVERT` Workflow and its binding.

### Migrations

- On D1, rebuilding or dropping a referenced table cascade-deletes its child rows. `scripts/check-migrations.ts` fails CI on such drops. Every wipe migration is added to `ALLOWED` there with a dated reason, as `0013` was.
- Each PR has at most one migration and deploys cleanly on its own. Migrations apply on merge, before the new code serves traffic.

### R2

Everything a board owns lives under `brands/{brandId}/boards/{boardId}/`, so deleting a board is one prefix delete.

## Editing

- `apply(doc, op)` and the client's optimistic sync stay pure over an assembled `CarouselDoc`: each slot's selected slide, in position order.
- From PR 8 on, the assembled document also carries each slot's unselected alternates (`alternates`, keyed by the slot's selected slide id, oldest first), so `apply` can validate `slide.select`, compute its inverse, and pick the newest remaining alternate after a delete. The carousel shown and exported is the selected projection of that document. `slide.add`, `slide.move` and `slide.remove` keep their names and act on slots: `slide.add` adds a slot, `slide.move` moves one, and `slide.remove` of a selected slide selects the newest alternate or, with none, removes the slot. `carousel_slide.position` orders a slot's alternates.
- The server loads the rows, applies the ops to the assembled document, and writes only the rows that changed, in the same D1 batch as the revision bump.
- New ops: `slide.addAlternate`, `slide.select`, plus image-layer support. Layer ops reach alternates too.
- `slide.select` is a revision, so undo works and each export revision is well defined.

### Variants

- Alternates share a slot. At most one is selected.
- Deleting the selected alternate selects the newest remaining one.
- Deleting the last alternate removes the slot. The last slot of a carousel cannot be deleted, as today.

## Glendy on a board

### One chat, one turn per message

- Each creator message starts a `glendy_turn`, run by a Workflow, with the same crash-safe one-model-turn-per-step loop as today.
- Glendy reads the board's chat before the message, without the server's steps, and the board's carousels as they are now: each one's title, whether it is drafted, and its slide count. A call a crash left without its result is left out, since the model's API refuses it.
- The board's message box sends once the board's turn has ended. The creator can type while Glendy answers.
- **Tags.** A message carries `refs`. Tagging "all" is resolved to concrete ids at send time and validated against the board.
- **Convert and create.** The picked styles and the creator's words become chat message 0. Creating a board with one video is `createBoard` with one source and a first message. Starting from scratch is zero sources.

### Board tools

| Tool | Does |
| --- | --- |
| `create_carousel({ brief })` | Starts a `create` task that drafts a new carousel on the board |
| `edit_carousel({ carouselId, brief })` | Starts an `edit` task on that carousel |
| `vary_slide({ carouselId, slideId, count, brief })` | Starts a `vary` task that adds `count` alternates to the slide's slot |

- Each call inserts a `glendy_task` and starts its Workflow. Tasks run in parallel, at most 6 at once per turn; the rest queue. The turn starts them after each model turn and polls them every 5 s, starting queued ones as others end.
- `create_carousel` also takes `style` (an exact style title, or null) and `aspect`. The task's first message is the brief, plus `Use my style "{title}".`, so the draft finds the style with its own tools. The board chat shows each call as a step with its task's status; the editor's panel shows only its carousel's task chat.
- A worker writes its own new slides and alternates directly.
- Edits to existing slides go through revision ops with the optimistic lock, and retry on conflict. The creator can edit by hand during a run, and neither side's edits are lost.
- Agent revisions record `actor_via = 'agent'` and the `task_id`, so the creator can undo them.

### Sources

- Adding a source only saves the row.
- Processing starts when a message is sent with that source attached. The turn's first step is written by the server, not decided by the model. It calls the existing idempotent `processPost` for each unprocessed source and shows each one as a tool call in the chat ("Processing @handle's video") with progress, then done or failed. A post that is already processed shows done at once.
- A source added mid-conversation is processed on the next send.
- **A failed or unsupported source** (processing failed, not a video, too long, unavailable) fails the turn. The chat shows the reason with **Remove and continue** and **Retry**.
- **No limit on sources.** Every source passes its full transcript and every storyboard sheet, exactly as `draftInput` in `src/server/carousel/analysis.ts` does today, under a header per source.
- **Too much context.** When a request exceeds the request cap (about 32 MB, `analysis.ts`) or the model's context, the turn fails with `context_too_large`. The chat names the sources and offers **Remove and continue**. Nothing is trimmed silently.
- As built in PR 11b: `addSources` adds posts to a board, checked as `createBoard` checks them, all or nothing, up to `MAX_BOARD_SOURCES` in all, and refused as `busy` while a turn or task runs, because one under way may be reading the board's sources. A post already on the board is ignored, so a retry is safe. On the board, "+ Video" by the message box opens the picker in a sheet; each video added since the last turn ended shows as a chip above the box until the next message, and its remove calls `removeSource`.
- The draft prompt's "every fact comes from the video" becomes "every fact comes from the sources; with no sources, from the creator's messages; ask rather than invent".

## Stitching

- The creator copies a slide into a slot as an alternate, or makes a new carousel from picked slides.
- A copy always makes new slide ids. Slides are never linked.
- Mixing aspects returns `aspect_mismatch`.
- Stitching works within one board.
- `stitchCarousel` makes a draft titled "Stitched carousel" from slide ids in the order given, an alternate included. The client names the new carousel's id, so a retry makes it once. The canvas places it like any new carousel.
- `copySlideToSlot` applies one `slide.addAlternate` of the copy, unselected, to the target carousel through the ops path, so the alternate cap applies and the editor's Undo removes it. It refuses the slide's own slot (`same_slot`).
- On the canvas, tagged slides offer "New carousel from N slides". Dragging a slide onto a slide of another slot copies it there; a carousel moves by its header.

## Save as style

- Glendy renders the selected slides with the export renderer and copies them into `carousel_style_image` rows with `source_carousel_id` set.
- The R2 keys are deterministic, `…/styles/{styleId}/from-{carouselId}-r{revision}-{i}`, so a retry is safe through the unique `r2_key`.
- The images count toward the style's 20-image limit.
- The creator saves as a new style or adds to an existing one.
- As built in PR 10: `saveAsStyle` starts or reuses the export of the revision and records the target on it (`carousel_export.style_id`). The EXPORT Workflow's last step copies the slides in, or the operation copies at once when the export is already ready, and `style_added` records how many of the slides the style holds. Slides go in order until the style has 20, so the creator reads "Added 6 of 9 slides; the style is full".

## Routes

| Route | Page |
| --- | --- |
| `/carousels` | The brand's boards |
| `/carousels/new` | Create a board |
| `/carousels/$boardId` | The board: canvas and chat |
| `/carousels/$boardId/$carouselId` | The focused editor, renamed from `carousels.$conversionId_.$carouselId.tsx` |

Media routes replace `src/routes/api/conversions/*`:

- `/api/boards/$boardId/photos/$photoId`
- `/api/boards/$boardId/sources/$sourceId/assets/$assetId`
- `/api/boards/$boardId/sources/$sourceId/storyboards/$sheet`

Old URLs may 404 after the wipe.

## Headless

Every action above is an operation in `src/server/<domain>/` with a zod input, an explicit actor, typed error codes and an idempotent retry, per `AGENTS.md`. Turns and tasks keep their state in D1 with an id and a status, so a headless client can start a turn, read its progress and tasks, and retry a failed one.

## Delivery

One PR at a time, each merged and deployed before the next starts. Each PR has at most one migration.

| # | PR | Proof |
| --- | --- | --- |
| 0 | This design doc | Docs only |
| 1 | Image layers: `Slide.photo` becomes an `image` layer across the document schema, editor, render, export and Glendy's tools. The migration wipes carousels. | Same flow as today; the photo is a movable layer |
| 2 | Slides as rows: `carousel_slot` and `carousel_slide` replace `carousel.doc`; readers use the assembled document. Wipe and new tables. | Same flow |
| 3 | Boards and sources: `board`, `board_source` and `photo` replace `video_conversion` and `carousel_photo`; new routes and `/api/boards`; the `CONVERT` Workflow is deleted and its wait moves to the start of Glendy's run. Still one video. Wipe and new tables. | Same flow under the new URLs; a second board on the same post does not reprocess it |
| 4 | Board chat and Glendy turns: `chat_message` and `glendy_turn` replace per-carousel conversations. The `TURN` Workflow (`glendy-turn`) writes processing as a `process_source` call the creator sees and the model doesn't, then hands the turn's carousel to the `CAROUSEL` Workflow. A failed source fails the turn; Retry is the turn's next attempt, and Pick another video starts a new board. Remove and continue first shows in PR 11, once another source can remain. Convert and Make slides land on the board page: its chat beside its carousels as cards, each appearing once Glendy starts drafting it and opening to its live editor, whose back arrow returns to the board. `sendMessage` is an operation with no message box until PR 5b. | The flow on the board: the processing step in Glendy's panel, the card that appears once Glendy drafts, a failed turn retried as attempt 2 |
| 5 | Parallel tasks and multi-style Convert: `glendy_task`, `glendy_task_message`, `create_carousel`. The turn runs Glendy, whose `create_carousel` calls each save a task; `glendy_turn.carousel_id` goes. The Styles picker picks many, with no cap: past 6, tasks queue. A carousel shows on the board once its task starts. | Pick 3 styles and get 3 carousels drafting at once |
| 5b | The composer: the board's message box, on `sendMessage`, with `busy` while a turn runs. Glendy reads the board's chat before the message, and the board's carousels as they are. Split from PR 5 to keep it reviewable. | Send a message on a board and watch Glendy answer |
| 6 | Freeform canvas: `board_x` and `board_y`; every carousel on the board's infinite canvas (`src/components/carousel-editor/workspace.tsx` is today's canvas), drag, open in the focused editor. | Drag a carousel, reload, and it stays; a click opens it |
| 7a | Tag and edit: @carousel, @slide and @all refs typed in the message box, `edit_carousel` tasks that edit in parallel with `apply_ops`, agent revisions (`actor_via = 'agent'`, `task_id`) in the creator's undo stack. | Tag All carousels, ask for punchier titles, and get an edit per carousel that Undo in the editor steps back |
| 7b | Canvas selection: click and shift-click carousels and slides on the canvas to add them as tags. | |
| 8 | Slide variants: alternates per slot, `slide.select`, `vary_slide`, alternates stacked under their slot, click to select. | |
| 9 | Stitching: copy a slide into a slot as an alternate, or make a new carousel from picked slides. | |
| 10 | Save as style: `source_carousel_id`; save as a new style or add to an existing one. | Save a carousel as a new style, then add to a style one short of full |
| 11 | Zero or many sources: start from scratch and attach several videos, on `/carousels/new` and on the board; `context_too_large`. | |
| 12 | Photo uploads: the `upload` photo origin; upload a photo and place it as an image layer. Image in the editor's toolbar, or a file dropped on the slide, saves it (`uploadPhoto`, `POST /api/boards/$boardId/photos/$photoId`) and adds it as a new image layer over the slide's background. The photo tools act on it when it is the slide's backmost image layer. Glendy has no tool that lists or places uploads. | Image, or drop a PNG, and the photo lands centered on the slide; Undo takes it off |

A PR too large to prove cleanly splits into two sequential PRs.

The canvas as built in PR 6: the board page reads `getBoardCanvas` (every carousel, oldest first, with its spot and the slides the creator sees) and draws it in `src/components/board-canvas.tsx`, with the layout in `src/lib/board-canvas.ts`. A carousel with no spot sits in a column at the row of its creation index, so moving one never moves another. A drag saves through `moveCarousel`, which writes no revision, since a spot is not document content. Moving a carousel does bump its `updated_at`.

## Out of scope

AI-generated photos, uploaded videos, PDFs, copying across boards, a brand photo library, and queueing a message while Glendy is busy.
