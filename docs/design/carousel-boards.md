# Carousel boards

Today a creator converts one TikTok or Instagram video into one carousel: a `video_conversion` row, one `carousel` with a JSON document, and one conversation with Glendy per carousel. Boards replace that model. A **board** is a brand's workspace. It holds zero or more **sources** (video posts now, uploads later), one chat with Glendy, and many carousels on a freeform infinite canvas.

The creator picks several styles or describes them in chat, and Glendy builds many carousel explorations in parallel. The creator tags one, several or all carousels, or single slides, and Glendy edits them. Any slide can get alternate variants, and the creator picks one per position. The creator stitches a final carousel from chosen slides, and can save a carousel as a new style or as inspiration in an existing style. No carousel is tied to a style: style context lives in the chat.

The feature is unreleased (sign-in is closed), so the old carousel data model is replaced, not migrated. Thomas approved wiping every existing carousel and conversion.

This document extends [Carousel editor](carousel-editor.md) and [Video to carousel](video-to-carousel.md). Where the two disagree, this one wins. The editor's operations, the one renderer, export, Remove captions and the crash-safe tool loop all carry over.

## Concepts

| Term | What it is |
| --- | --- |
| Board | A brand's workspace. Called "board" in the UI. Holds sources, one chat and many carousels |
| Source | Something Glendy reads to write carousels. A video post (`kind = 'post'`) for now |
| Carousel | An ordered list of slots, each showing one selected slide |
| Slot | One position in a carousel. Holds one or more alternate slides |
| Slide | One design: its layers. Exactly one slide per slot is selected |
| Photo | A stored image that an image layer shows: a video frame, an edit, and later an upload |
| Turn | Glendy's answer to one creator message |
| Task | One parallel worker a turn starts: create a carousel, edit one, or vary a slide |

## Data model

```
brand 1──* board 1──* board_source *──1 post (hub; processed once, shared by boards)
            │   1──* photo
            │   1──* carousel 1──* carousel_slot 1──* carousel_slide
            │   │             1──* carousel_revision, carousel_export, photo_edit
            │   1──* chat_message
            │   1──* glendy_turn 1──* glendy_task 1──* glendy_task_message
carousel_style_image.source_carousel_id ──► carousel (set null)
```

### `board`

| Column | Notes |
| --- | --- |
| `id` | The client may supply a uuid. Create is insert-or-ignore plus an ownership check, so a retried create returns the same board |
| `brand_id` | FK `brand`, cascade |
| `created_by_user_id` | FK `user` |
| `title` | Default `''` |
| `created_at`, `updated_at` | Index `(brand_id, updated_at)` |

### `board_source`

| Column | Notes |
| --- | --- |
| `id`, `board_id` | `board_id` FK cascade |
| `kind` | FK lookup `source_kind`: `post` for now |
| `post_id` | FK `post` cascade. Set when `kind = 'post'`. Partial unique `(board_id, post_id) WHERE post_id IS NOT NULL`, index `(post_id)` |
| `added_by_user_id`, `created_at` | |

A source has no status column. Readiness is derived from `post.process_status`, `post.media_type` and the block reason, as `toView` in `src/server/carousel/conversions.ts` does today. Download, transcript and storyboard stay on the shared hub `post` and `post_asset`, so a post another board already uses is not processed again.

### `photo`

Replaces `carousel_photo`. Photos belong to the board; boards never share photos.

| Column | Notes |
| --- | --- |
| `id`, `board_id`, `brand_id` | Both FKs cascade |
| `origin` | FK `photo_origin`: `frame`, `edit` now, `upload` in PR 12, `generated` later (not in this feature) |
| `source_id` | FK `board_source`, set null |
| `asset_id` | FK `post_asset`, set null |
| `time_ms`, `from_photo_id`, `edit`, `width`, `height` | As in `carousel_photo` |
| `r2_key` | Unique |
| `created_at` | Partial unique `(board_id, asset_id, time_ms) WHERE origin = 'frame'`, so a moment is cut once per board |

### `carousel`

| Column | Notes |
| --- | --- |
| `id`, `board_id`, `brand_id` | FKs cascade |
| `created_by_user_id`, `title`, `aspect` | |
| `plan` | JSON. The look tokens, so later variants match |
| `board_x`, `board_y` | Real, nullable. Null means auto-place on the canvas |
| `revision` | The optimistic lock. Every write is `WHERE revision = ?` |
| `created_at`, `updated_at` | |

The end state has no `doc`, `status`, `attempt`, `model`, `progress` or `error` columns. Generation state lives on slides and on Glendy's tasks.

### `carousel_slot` and `carousel_slide`

| Table | Columns | Notes |
| --- | --- | --- |
| `carousel_slot` | `carousel_id`, `id`, `position` real, `created_at` | PK `(carousel_id, id)`. A fractional position, so a move rewrites one row |
| `carousel_slide` | `id` global PK, `carousel_id` FK cascade, `slot_id`, `content` json, `selected` bool, `status`, `building` json, `task_id` null, timestamps | FK `(carousel_id, slot_id)` → `carousel_slot` cascade. Partial unique `(carousel_id, slot_id) WHERE selected = 1` |

- `content` is the slide's layers. `status` is `generating`, `ready` or `failed`. `building` is the live preview while Glendy writes the slide; it replaces `carousel.progress`.
- Slide ids are global. A copy always mints new ids. Today `duplicateCarousel` copies the document with the same slide ids (`src/server/carousel/carousels.ts`), which the new model forbids.

### Slides are layers only

`Slide.photo`, the background photo, is removed. A new `image` layer takes its place:

```ts
z.object({ type: z.literal('image'), ...Base, h: z.number().positive(), photoId: Id, crop: Crop })
```

A full-bleed background is an image layer that covers the slide. Html layers keep `<img src="photo:ph_…">`. This is the Canva model Thomas asked for: Glendy draws decorative elements in code, and photos are elements, from a video frame, an upload, or later an AI-generated image.

### History, exports and photo edits

- `carousel_revision`: as today (`ops`, `inverse`, `batch_id` unique per carousel, `undoes`) plus `task_id`. `actor_via` gains `agent`.
- `photo_edit`: as today, but `slide_id` becomes FK `(carousel_id, slide_id)` → `carousel_slide` cascade (today it is plain text). The result is a photo with origin `edit` that replaces the source photo on that image layer.
- `carousel_export` and `carousel_export_image`: recreated with the same columns.

### Chat, turns and tasks

| Table | Columns | Notes |
| --- | --- | --- |
| `chat_message` | `id`, `board_id` FK cascade, `seq`, `role` FK `message_role`, `content` json, `refs` json null, `turn_id` null, `created_at` | One chat per board. Unique `(board_id, seq)`. A user message's id comes from the client, so a double send inserts once. `content` is `StoredModelMessage[]` with images as R2 keys, as today. `refs` is `{ carouselIds, slideIds, sourceIds }` |
| `glendy_turn` | `id`, `board_id` FK cascade, `trigger_message_id` unique, `status`, `attempt`, `live` json, `error_code`, `error_detail`, `created_at`, `finished_at` | One per user message. `status` is `queued`, `waiting_for_sources`, `running`, `done` or `failed`. The Workflow instance id is `${id}-${attempt}`, started once as today. `live` is the reply in flight, as `carousel_conversation.live` is today. Partial unique: one active turn per board, so a second send returns `{ ok: false, error: 'busy' }` |
| `glendy_task` | `id`, `turn_id` FK cascade, `board_id`, `kind`, `key`, `carousel_id`, `slot_id`, `slide_id`, `input` json, `status`, `attempt`, `summary`, `error_code`, `error_detail`, timestamps | One per parallel worker. `kind` is `create`, `edit` or `vary`. `key` is the model's tool call id, unique per turn, so a retried turn never doubles work. Ids derive from the key, so retries converge. `input` is zod-checked per kind and holds the brief and a snapshot of the source ids |
| `glendy_task_message` | `task_id` FK cascade, `seq`, `role`, `content` json | Unique `(task_id, seq)`. The task's own tool loop, one model turn per Workflow step, reading its history from D1 as the draft loop does today |

### Styles

`carousel_style_image.source_carousel_id` is a new column, FK `carousel` on delete set null. It is added with `ADD COLUMN`, not a table rebuild.

### Deleted

`video_conversion` (and its unique `(brand_id, post_id)`), `conversion_status`, `carousel_photo`, `carousel_conversation`, `carousel_message`, the `carousel.doc`, `status`, `attempt`, `model`, `progress` and `error_*` columns, `carousel_status` once nothing uses it, and the `CONVERT` Workflow and its binding.

### R2

Everything a board owns lives under one prefix, so deleting a board is one `deleteAll`:

```
brands/{brandId}/boards/{boardId}/photos/{photoId}.jpg
brands/{brandId}/boards/{boardId}/carousels/{carouselId}/exports/{exportId}/…
brands/{brandId}/boards/{boardId}/carousels/{carouselId}/drafts/…   renders Glendy checked its work with
```

### Migrations on D1

Rebuilding or dropping a referenced table cascade-deletes its child rows, and D1 still reports success. `scripts/check-migrations.ts` fails CI on such a drop. Every wipe migration in this feature is added to `ALLOWED` there with a dated reason, as `0013_post_hub.sql` was. Migrations start at `0023`. Each PR has at most one migration and deploys cleanly on its own.

## Behavior

### Edits

- `apply(doc, op)` and the client's optimistic sync stay pure over an assembled `CarouselDoc`: each slot's selected slide, in position order. The server loads the rows, applies the ops, and writes only the changed rows in the same D1 batch as the revision bump.
- New ops: `slot.add`, `slot.move`, `slot.remove`, `slide.addAlternate`, `slide.select`, and image-layer support in the layer ops.
- `slide.select` is a revision, so undo works and each export revision is well defined.

### Variants

Alternates share a slot, and at most one is selected. Deleting the selected alternate selects the newest one left. Deleting the last alternate removes the slot. The last slot of a carousel cannot be deleted, as today.

### Glendy on a board

Glendy's board tools are:

- `create_carousel({ brief })`
- `edit_carousel({ carouselId, brief })`
- `vary_slide({ carouselId, slideId, count, brief })`

Each call inserts a `glendy_task` and starts its Workflow. Tasks run in parallel, at most 6 at a time per turn, and the rest queue. A worker writes its own new slides and alternates directly. Edits to existing slides go through revision ops with the optimistic lock and retry on conflict, so the creator can edit by hand during a run and nothing is lost. Agent revisions record `actor_via = 'agent'` and the `task_id`.

### Tags

A message carries `refs`. "All" is resolved to concrete ids when the message is sent, and every id is checked against the board.

### Create and Convert

The picked styles and the creator's words become chat message 0. Creating a board from one video is `createBoard` with one source and a first message. Starting from scratch is `createBoard` with zero sources.

### Sources

- Adding a source only saves the row.
- Processing starts when a message is sent with that source attached. The turn's first step is written by the server, not decided by the model: it calls the existing idempotent `processPost` for each unprocessed source and shows each as a tool call in the chat ("Processing @handle's video") with its progress, then done or failed. An already processed post shows done at once.
- A source added mid-conversation is processed on the next send.
- A failed or unsupported source (processing failed, not a video, too long, unavailable) fails the turn. The chat shows the reason with **Remove and continue** and **Retry**.
- Sources have no limit. Every source passes its full transcript and every storyboard sheet, as `draftInput` in `src/server/carousel/analysis.ts` does today, under a header per source. A request over the request cap (about 32 MB) or the model's context fails the turn with `context_too_large`. The chat names the sources and offers **Remove and continue**. Nothing is trimmed silently.
- The draft prompt's "every fact comes from the video" becomes "every fact comes from the sources; with no sources, from the creator's messages; ask rather than invent".

### Stitching

Stitching copies slides with new ids; it never links them. Mixed aspects return `aspect_mismatch`. Stitching works within one board.

### Save as style

Save as style renders the selected slides with the export renderer and copies them into `carousel_style_image` rows with `source_carousel_id`. R2 keys are deterministic, `…/styles/{styleId}/from-{carouselId}-r{revision}-{i}`, so a retry is safe through the unique `r2_key`. The images count toward the 20-image style limit.

## Routes

| Route | Shows |
| --- | --- |
| `/carousels` | The brand's boards |
| `/carousels/new` | Create a board |
| `/carousels/$boardId` | The board: canvas and chat |
| `/carousels/$boardId/$carouselId` | The focused editor (today's `carousels.$conversionId_.$carouselId.tsx`, renamed) |

Media routes replace `src/routes/api/conversions/*`:

- `/api/boards/$boardId/photos/$photoId`
- `/api/boards/$boardId/sources/$sourceId/assets/$assetId`
- `/api/boards/$boardId/sources/$sourceId/storyboards/$sheet`

Old URLs may answer 404 after the wipe.

## Out of scope

AI-generated photos, uploaded videos (later they become hub posts with platform `upload`), PDFs, copying across boards, a brand photo library, and queueing messages while Glendy works.

## Delivery

Each PR merges and deploys before the next one starts. Each keeps the app working end to end.

| PR | Change | Migration |
| --- | --- | --- |
| 0 | This document | None |
| 1 | Image layers: `Slide.photo` becomes an `image` layer in the document schema, the editor, the renderer, export and Glendy's tools. Same flow as today; the photo is a movable layer | Wipe carousels |
| 2 | Slides as rows: `carousel_slot` and `carousel_slide` replace `carousel.doc`. Readers use the assembled document. Same flow | Wipe, new tables |
| 3 | Boards and sources: `board`, `board_source` and `photo` replace `video_conversion` and `carousel_photo`. New routes and `/api/boards`. The `CONVERT` Workflow is deleted; its wait moves to the start of Glendy's run. Still one video. Proof: the same flow under the new URLs, and a second board on the same post does not process it again | Wipe, new tables |
| 4 | Board chat and Glendy turns: `chat_message` and `glendy_turn` replace per-carousel conversations. Processing shows as a tool call. A failed source offers Remove and continue and Retry | New tables |
| 5 | Parallel tasks and multi-style Convert: `glendy_task`, `glendy_task_message`, `create_carousel`. Pick 3 styles and get 3 carousels drafting at once | New tables |
| 6 | Freeform canvas: `board_x` and `board_y`. Every carousel on the board's infinite canvas, drag, open in the focused editor | Columns |
| 7 | Tag and edit many: `@carousel`, `@slide` and `@all` refs, `edit_carousel` tasks, undo of agent edits | If needed |
| 8 | Slide variants: alternates per slot, `slide.select`, `vary_slide`, alternates stacked under their slot, click to select | If needed |
| 9 | Stitching: copy a slide into a slot as an alternate, or make a new carousel from picked slides | None expected |
| 10 | Save as style: `source_carousel_id`; save as a new style or add to an existing one | Column |
| 11 | Zero or many sources: start from scratch and attach several videos, on `/carousels/new` and on the board; `context_too_large` | None expected |
| 12 | Photo uploads: the `upload` photo origin; upload a photo and place it as an image layer | Lookup row |

A PR too large to prove cleanly is split into two sequential PRs.

## Decisions

Thomas approved this design and its delivery order on 2026-12-05:

1. The old carousel and conversion data is wiped, not migrated, because the feature is unreleased.
2. No carousel is tied to a style. Style context lives in the chat.
3. A board's sources are processed on the shared hub post, once, when a message first needs them.
4. A failed or oversized source fails the turn with a clear reason. Nothing is trimmed silently.
5. Stitching and variants copy slides. Nothing links across carousels.
6. Photos are image layers. A slide has no background photo of its own.
