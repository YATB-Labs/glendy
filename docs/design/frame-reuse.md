# Frame Reuse Across Carousels

A creator can reference another carousel in the same brand and import one or more of its frames verbatim onto the current board — manually in the editor, through MCP, or through Glendy's in-app board chat — and can pin reusable slides (such as a recurring CTA) on a style so future generations include them verbatim instead of redesigning them.

**Target workflow**

1. Finish *"How to Become an AI-Native Dev, Part 1"* — an 8-slide carousel whose final slide is a *"This carousel was created + posted via glendy.ai"* CTA (an `html` layer with an inline SVG logo).
2. Save that carousel into the **"YATB"** style (and optionally pin slide 8 as an always-append CTA).
3. When converting Episode 2 via `convert_post` or starting a styled draft via `create_carousel({ styleId })` — or when building Episode 2 on the board manually / via MCP / via board chat — reuse that exact CTA slide verbatim instead of asking an LLM to recreate it.

> Glendy's built-in agent was removed on 2026-12-28. What this document says about the board chat, `askGlendy` and styled drafts is history. The import works in the editor and over MCP.

## Status and decisions

Phase 1 (cross-carousel frame import) is built. Phases 2 and 3 below are future work and not built.

Thomas's decisions (2026-12-18), which override anything below that disagrees:

- **Copies, never live links.** Editing or deleting the source never changes the target.
- **Import as-is.** No rescaling when aspect ratios differ: cropping or empty space is fine, and the agent resizes only when asked. There is no `aspectMode`.
- **Same brand only.**
- **The board agent may read other same-brand carousels, read-only.** It writes only to the open carousel.
- **The board UI is a rail panel, not a dialog.** A **Carousels** tool sits on the editor's left rail next to Text, Elements and Uploads (and in the phone dock), so the board stays visible.
- **Out of phase 1:** the video-conversion draft agent (`draft-agent.ts`, `carousel-workflow.ts`), style-pinned slides, style template tables, `style_id` columns and `{{episode}}` placeholders.

---

## 1. Current State

### Board, frame, layer, and photo data model

| Concept | Source of truth | Key details |
| --- | --- | --- |
| Carousel document | `src/lib/carousel-doc.ts` (`CarouselDoc`, `Board`, `Slide`, `Layer`) | Stored as JSON in `carousel.doc` (`src/server/db/schema.ts:786-819`), max `MAX_DOC_BYTES = 256 * 1024` (256 KiB), no slide/frame count cap (removed in PR #207). |
| Final Carousel vs Board | `src/lib/carousel-doc.ts:108-122` | `doc.slides` holds linked Final Carousel slides in order. `doc.board.pool` holds unplaced board frames. `doc.board.loose` (`id: 'bd_board000'`) holds loose canvas layers. `doc.board.frames` maps `slideId → { x, y }` in frame-width/frame-height units. `doc.board.slots` holds `(Id \| null)[]` when empty placeholder slots exist. |
| Layer union | `src/lib/carousel-doc.ts:72-101` | Four strict variants (`MAX_LAYERS = 100` per slide): `text`, `shape`, `html` (`MAX_HTML = 16_000`, sanitized by `src/server/carousel/html.ts`), and `photo` (`photoId`, `crop`, look fields). Coordinates: `x`, `w`, `h`, and text `size` are fractions of `DESIGN_WIDTH` (1080 px); `y` is a fraction of slide height (`1080 / ASPECT_RATIO[aspect]`). |
| Optimistic concurrency & log | `src/server/db/schema.ts:809-846`, `src/server/carousel/carousels.ts:195-363` | Every edit increments `carousel.revision` (`WHERE revision = ?`) and inserts a `carousel_revision` row (`ops`, `inverse`, `batch_id` unique per carousel, `actor_via`: `'web' \| 'system' \| 'mcp'`, `undoes`). Disjoint ops merge up to `MAX_MERGE_GAP = 50`; `applyPlannedCarouselOps` recomputes positions inside the conflict-retry loop. |
| Slide photos (`ph_…`) | `src/server/db/schema.ts:889-920`, `src/server/carousel/photos.ts`, `src/server/carousel/keys.ts` | **Scoped to `video_conversion`, not to a single carousel.** Each `carousel_photo` row has `conversion_id`, `brand_id`, `origin` (`'frame' \| 'edit' \| 'library'`), `time_ms`, `from_photo_id`, `asset_id`, `r2_key` (`brands/{brandId}/conversions/{conversionId}/photos/{photoId}.jpg`), `width`, `height`. Scratch carousels each get a synthetic conversion (`sc_<id>`), so two scratch carousels never share a `conversion_id`. |
| Brand uploads (`as_…`) | `src/server/db/schema.ts:923-963`, `src/server/carousel/library-photos.ts` | Scoped to `brand_id` (`brand_asset`). Picking an upload for a carousel calls `usePhotoForCarousel`, which copies its bytes once into `carousel_photo` (`origin = 'library'`, `asset_id = as_…`, unique per `(conversion_id, asset_id)`), so deleting an upload never breaks a slide. |
| Photo validation & serving | `src/server/carousel/carousels.ts:263-286`, `src/server/carousel/photos.ts:26-38,80-88`, `src/server/carousel/render.ts:210-231` | On every write, `photoProblem(row.conversionId, ops)` collects `photoId`s from both `PhotoLayer.photoId` and `<img src="photo:ph_…">` inside `HtmlLayer.html` (via `slidePhotos`/`photoRefs`) and verifies every id exists in `carousel_photo` for `row.conversionId` (chunked 99 at a time by `conversionPhotos` per PR #211). Both `/api/conversions/:conversionId/photos/:photoId` (`conversionPhotoKey`) and `/api/render/:carouselId/photos/:photoId` (`renderPhotoKey`) enforce `carousel_photo.conversion_id = target.conversionId`. |

### `frame.duplicate`

- Pure helpers `cloneSlide` and `duplicateFrameOps` live in `src/lib/carousel-doc.ts:480-489`.
- `cloneSlide` mints a new `sl_…` id and fresh `ly_…` ids for all layers, preserving `photoId`s and `html` verbatim.
- `duplicateFrameOps` places the copy below the original (`availableFramePos(doc, { x: origin.x, y: origin.y + 1.28 })`), emitting `frameSequenceOps(doc, { op: 'slide.add', after: target.id, slide, frame })` for Final Carousel slides or `[{ op: 'pool.add', slide, ...position }]` for pool frames.
- Called from the editor (`duplicateFrame` in `src/components/carousel-editor/editor.tsx:279-282`) and from `update_carousel` (`expandCarouselOps` in `src/server/carousel/tools.ts:204,218-223`).
- It works only within a single carousel because it assumes matching `conversionId` (no photo re-import) and matching `aspect`.

### How styles reference carousels (inspiration vs made)

- A style (`carousel_style`, `src/server/db/schema.ts:1182-1267`) holds three kinds of references:
  1. **Uploaded/starter images** (`carousel_style_image`, up to `MAX_IMAGES = 20`), stored under `brands/{brandId}/styles/{styleId}/{imageId}`.
  2. **Inspiration carousels** (`carousel_style_post`, `src/server/styles/inspiration.ts`, up to `MAX_CAROUSELS = 10`): links to external TikTok/Instagram `post` rows whose downloaded slide JPEGs live in `post_asset`.
  3. **Made-in-Glendy carousels** (`carousel_style_carousel`, `src/server/styles/made-carousels.ts`, `src/server/styles/made-carousel-view.ts`, up to `MAX_CAROUSELS = 10`): links `(style_id, carousel_id)` with optional `slide_ordinals` (`number[] | null`, 0-based). It references the live `carousel.id` (`ON DELETE CASCADE`) rather than a snapshot; `shownExportId` resolves the carousel's newest `ready` `carousel_export`.
- **PR #212 (`feat/mcp-style-editing`, commit `86c53a0`)** adds `editStyle` (`src/server/styles/edit.ts`) and MCP tools `create_style`, `create_starter_styles`, `update_style`, and `delete_style` (`src/server/mcp/tools.ts`). `update_style` accepts `addCarousels: [{ carouselId, slides?: number[] }]` (1-based slide numbers converted to 0-based ordinals for `saveCarouselToStyles`).
- **Critical gap today:** `styleSnapshot()` (`src/server/styles/styles.ts:407-435`) returns only `instructions` and flattened reference image R2 keys (`carousel_export_image` JPEGs for made carousels). Neither the draft generator nor `get_style` receives the underlying `Slide` JSON of a made carousel, and a style has no concept of a "pinned / use-verbatim" slide.

### Style-driven generation paths

Glendy currently has **two separate generation pipelines**, and both need to honor pinned slides:

1. **Video-to-carousel (`convert_post` / `generate_carousel` → `CarouselWorkflow`):**
   - `StylePicker` (`src/components/style-picker.tsx`) turns the picked style into a free-text prompt via `carouselRequest(style.title)` (`"Turn this video into an Instagram carousel in my style, YATB."`) and sends `message` — **not** `styleId` — to `convertPost` (`src/server/carousel/conversions.ts:291-353`) or `generateCarousel` (`src/server/carousel/carousels.ts:750-813`).
   - `ConversionWorkflow` (`src/server/carousel/workflow.ts`) processes the video, then calls `startFirstCarousel` → `CarouselWorkflow` (`src/server/carousel/carousel-workflow.ts`).
   - `CarouselWorkflow` runs `DRAFT_TOOLS` (`src/server/carousel/draft-agent.ts:106-184`): `list_styles` → `get_style` (`styleAnswer` in `src/server/carousel/analysis.ts:93-98`, capped at 20 JPEGs / 15 MB) → `set_outline` → `write_slide` (HTML/photo only, `MAX_DRAFT_SLIDES = 8`) → `render_slide` → `render_carousel` → `finish` → `saveDraft()` → `writeDraft()`.
   - Even if a style includes Episode 1 as a made carousel, the draft model only sees its rendered JPEGs and is told *"Take the look from them, never the content."* It has no mechanism to import or append a verbatim slide.

2. **Styled scratch carousel (`create_carousel` with `styleId` → `CAROUSEL_ASK`):**
   - `createStyledScratchCarousel` (`src/server/carousel/scratch.ts`) accepts an explicit `styleId`, verifies the style via `styleSnapshot`, creates a 1-slide blank draft carousel via `createScratchCarousel`, and calls `askGlendy` with `scratchStyleRequest(style.title, topic)`.
   - `CAROUSEL_ASK` (`src/server/carousel/takes.ts:290-447`, `src/server/carousel/ask-agent.ts`) runs the **board-chat tool loop** (`CHAT_TOOLS`), which calls `list_styles`, `get_style` (from `src/server/carousel/tools.ts`, returning `style.madeCarousels` metadata + paged images), and constructs slides using `create_frame` / `update_frame` / `update_carousel`.

### Board-agent tool registry vs MCP tools

- **Shared board registry:** `TOOLS` in `src/server/carousel/tools.ts:331-631` defines 28 tools (`get_carousel`, `get_frame`, `create_frame`, `update_frame`, `update_carousel`, `duplicate_carousel`, `get_style`, `list_uploads`, `get_photo`, `upload_media`, `draft_caption`, publish tools, etc.).
- **MCP surface:** `src/server/mcp/tools.ts` combines `MCP_ONLY_TOOLS` (account-wide tools: `list_brands`, `list_carousels`, `create_carousel`, `delete_carousel`, `list_styles`, plus PR #212's `create_style` / `create_starter_styles` / `update_style` / `delete_style`, conversions, exports, signed media uploads) with every tool in `TOOLS` (mapped 1:1 to `CAROUSEL_TOOL_META`). `src/server/mcp/protocol.test.ts:309-325` strictly enforces parity between `TOOLS`, `CAROUSEL_TOOL_META`, `MCP_TOOLS`, and `CHAT_TOOLS`, and enforces the tool-verb whitelist (`VERBS` from PR #203).
- **Board-chat agent surface:** `CHAT_TOOLS` (`src/server/carousel/ask-agent.ts:27-34`) exposes every tool in `TOOLS` with `FILLED = new Set(['carouselId', 'batchId', 'brandId'])` stripped from their JSON schemas, plus `list_styles` and `ask_questions`. At execution time, `runChatCall` (`src/server/carousel/takes.ts:370-389`) forcefully injects `{ carouselId: run.carouselId, batchId: uuidFrom(...) }` and `liveActor: GLENDY_ACTOR`.
- **Consequence for cross-carousel reuse in board chat:** Today the board chat agent (1) does not have `list_carousels` (it is in `MCP_ONLY_TOOLS`), and (2) cannot call `get_carousel` or `get_frame` on another carousel because `carouselId` is stripped and overwritten with `run.carouselId`. Any cross-carousel import tool in `TOOLS` must name its source parameter `sourceCarouselId` (never `carouselId`), and board chat needs read-only discovery of same-brand carousels.

---

## 2. Copy vs Link Semantics

### Options considered

| Dimension | One-time copy (deep clone) | Live link / synced component |
| --- | --- | --- |
| Document & revision model | Fits `CarouselDoc` + `carousel_revision` cleanly. Target carousel remains self-contained; single atomic revision, single `undoCarousel`, normal `carousel_export` snapshots. | Breaks single-carousel authority: editing Source A would mutate Target B without a revision on B, breaking `opsConflict`, `undoCarousel`, Durable Object live broadcasts (`live-room.ts`), and export staleness checks. |
| Per-episode edits | Editing `"Part 1"` → `"Part 2"` or nudging a layer on Episode 2 never touches Episode 1. | Requires instance overrides, detached states, and a component-library UX before a creator can safely tweak a single word. |
| Source deletion | Deleting Episode 1 (or its conversion) never breaks Episode 2 — matching Glendy's Uploads invariant (`library-photos.ts`). | Either blocks deletion of old carousels, silently detaches them, or breaks downstream boards. |
| Propagating future updates | Handled at the **style level** (Section 3): updating a style's pinned CTA updates all *future* carousels without rewriting past ones. | Mutates already-finished/published carousels unless explicitly locked. |

### Recommendation for v1: **One-time copy**

Import performs a **deep copy** of each selected `Slide` with fresh `sl_…` and `ly_…` ids, copied photos (when crossing conversions), and zero runtime coupling to the source carousel.

- Keep `CarouselDoc`'s schema unchanged in v1 (no live-link indirection, no cross-carousel foreign keys inside JSON).
- If creators later want to propagate an updated CTA to existing un-exported drafts, we can add an explicit, pull-based *"Replace from style"* action in a future phase — never silent cross-carousel mutation.

### Photo ownership & re-importing `ph_…`

A source slide can reference photos in two places, both returned by `slidePhotos(slide)` (`src/lib/carousel-doc.ts:526`):
1. `PhotoLayer.photoId` (`"ph_…"`)
2. `<img src="photo:ph_…">` inside `HtmlLayer.html` (matched by `PHOTO_REF` / `photoRefs`)

Because `carousel_photo` belongs to `conversion_id`:

- **Case A — Same conversion (`source.conversionId === target.conversionId`):**
  Every `ph_…` already belongs to `target.conversionId`. Reuse `photoId`s verbatim with zero R2 copies and zero DB writes (same behavior as `duplicateCarousel`).
- **Case B — Different conversion (`source.conversionId !== target.conversionId`):**
  Every referenced `ph_…` must be materialized in `target.conversionId` and rewritten in both `PhotoLayer.photoId` and `HtmlLayer.html` (`src="photo:<old>"` → `src="photo:<new>"`) before committing the op batch:
  1. **Source photo has `origin = 'library'` and a non-null `assetId` whose `brand_asset` still exists and is `ready` in `target.brandId`:**
     Call `usePhotoForCarousel(actor, { carouselId: target.id, assetId })` (`src/server/carousel/library-photos.ts`). This reuses the existing `carousel_photo_library_unique` `(conversion_id, asset_id)` index, keeps `asset_id` populated (so `carouselCount` and upload display names stay accurate), and deduplicates across repeated imports.
  2. **Source photo is a video `'frame'`, an `'edit'` (Remove captions), a previous `'import'`, or a `'library'` photo whose original upload was deleted:**
     Copy the bytes in R2 from `sourcePhoto.r2Key` to `photoKey(target.brandId, target.conversionId, newId)` (preserving `httpMetadata.contentType ?? 'image/jpeg'`) and insert a `carousel_photo` row on `target.conversionId` with:
     - `origin = 'import'` (new value in the `photo_origin` lookup table: `INSERT INTO photo_origin (code) VALUES ('import')` — no table rebuild, honoring D1's *"Never rebuild a referenced table"* rule in `src/server/db/schema.ts:99`).
     - `time_ms = null` (**must be null**: `carousel_photo_frame_unique` is unique on `(conversion_id, time_ms)` for frames, and the editor opens the video `FrameTimeline` scrubber whenever `timeMs !== null` — an imported still from Episode 1 does not belong to Episode 2's video timeline).
     - `from_photo_id = sourcePhoto.id` (plain text, not a FK, so deleting the source conversion later never cascades).
     - `asset_id = null`, `width = sourcePhoto.width`, `height = sourcePhoto.height`.
     - Add partial unique index `carousel_photo_import_unique` on `(conversion_id, from_photo_id) WHERE origin = 'import'` so re-importing the same frame or retrying a failed request converges on one `carousel_photo` row and one R2 object (using the same insert-or-ignore + winner-readback + loser-R2-delete race pattern as `framePhotos` and `usePhotoForCarousel`).
- **As built:** the copy keeps the source file's content type, inserts one row per statement (`onConflictDoNothing`), and reads the winners back from `carousel_photo_import_unique`; a loser deletes its R2 file. A photo missing from the source conversion or from R2 makes the import `photo_missing` before any op lands. Migration `0066_carousel_photo_import.sql` adds the `import` origin and the index.
- **Zero-photo fast path (Thomas's CTA slide):** When `slidePhotos(slide).length === 0` (e.g. an `html` layer with inline SVG logo, text, and shapes), zero R2 reads/writes and zero `carousel_photo` inserts occur.

### Fonts and HTML layers

- **Fonts:** All 16 supported fonts (`FONTS` in `src/lib/fonts.ts`) are global — `TikTok Sans` is bundled in `src/styles.css` and the other 15 load via `slideFontLinks` on both the editor and `/render/carousels/$carouselId`. Both `TextLayer.font` and inline `font-family` styles inside `HtmlLayer.html` transfer identically with no extra asset copying.
- **HTML layers & inline SVGs:**
  - `sanitizeHtml` (`src/server/carousel/html.ts`) is idempotent and allows inline `<svg>` (with `<defs>`, gradients, `<clipPath>`, paths) and `<img src="photo:ph_…">`.
  - Rewrite `src="photo:<old>"` → `src="photo:<new>"` on the cloned `HtmlLayer.html` before `applyPlannedCarouselOps` runs `sanitizeOp`.
  - `HtmlContent` (`src/components/carousel-slide.tsx:143-155`) scopes every SVG `id="…"` and `url(#…)` with a React `useId()` prefix at render time, so imported SVGs never clash with existing slides or repeated imports.
  - Because the imported slide lands as ordinary `Layer`s, its text slots (`extractHtmlTextSlots`) and solid colors (`extractHtmlColors`) stay immediately editable by hand and via `html.setText` / `html.setColor`.

---

## 3. Style-Level "Pinned" / Reusable Slides

### Data model

Add a style-owned template table rather than hanging pinned flags off `carousel_style_carousel`.

**Why not a column on `carousel_style_carousel`?**
`carousel_style_carousel.carousel_id` has `ON DELETE CASCADE` (`src/server/db/schema.ts:1259`) and references live `slide_ordinals`. If a creator deletes Episode 1 or reorders its slides, a pinned CTA linked only by `(carousel_id, ordinal)` would disappear or silently point at the wrong slide.

**Proposed tables (new migration, no existing table rebuilds):**

```sql
-- Lookup table for how generation treats a pinned slide (D1-safe enum pattern).
CREATE TABLE style_template_placement (
  code TEXT PRIMARY KEY
);
INSERT INTO style_template_placement (code) VALUES ('prepend'), ('append'), ('library');

-- A self-contained reusable slide owned by a style.
CREATE TABLE carousel_style_template (
  id                 TEXT PRIMARY KEY,              -- e.g. 'st_...'
  style_id           TEXT NOT NULL REFERENCES carousel_style(id) ON DELETE CASCADE,
  name               TEXT NOT NULL,                 -- 1..80 chars, e.g. 'Glendy CTA'
  placement          TEXT NOT NULL REFERENCES style_template_placement(code),
  ordinal            INTEGER NOT NULL,              -- 0-based order within style
  aspect             TEXT NOT NULL,                 -- '4:5' | '1:1' | '9:16' | '16:9'
  slide              TEXT NOT NULL,                 -- JSON Slide (layers + background)
  source_carousel_id TEXT REFERENCES carousel(id) ON DELETE SET NULL,
  source_slide_id    TEXT,                          -- provenance only
  created_by_user_id TEXT NOT NULL REFERENCES user(id),
  created_at         INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at         INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX carousel_style_template_style_idx
  ON carousel_style_template(style_id, placement, ordinal);

-- Style-owned copies of any ph_... photos referenced by carousel_style_template.slide.
-- Stored in R2 under brands/{brandId}/styles/{styleId}/templates/{templateId}/{photoId}.jpg.
-- Deleted automatically with deleteAll(stylePrefix(...)) when the style is deleted.
CREATE TABLE carousel_style_template_photo (
  template_id  TEXT NOT NULL REFERENCES carousel_style_template(id) ON DELETE CASCADE,
  photo_id     TEXT NOT NULL,                       -- matches photoId / photo:<id> inside slide JSON
  asset_id     TEXT REFERENCES brand_asset(id) ON DELETE SET NULL,
  r2_key       TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  PRIMARY KEY (template_id, photo_id)
);
```

- **Placement values:**
  - `'append'` — always placed verbatim at the end of generated carousels in this style (Thomas's Glendy CTA).
  - `'prepend'` — always placed verbatim at the start (e.g. a recurring series intro card).
  - `'library'` — saved in the style for one-click manual/agent import, never auto-inserted during generation.
- **Limits:** `MAX_STYLE_TEMPLATES = 10` per style; `MAX_AUTO_PINNED = 3` combined `'prepend'` + `'append'` slides per style so generated carousels still leave room for content slides.
- **Style deletion:** Because template photo R2 keys live under `brands/{brandId}/styles/{styleId}/templates/…`, `deleteStyle()` (`src/server/styles/styles.ts:264`) cleans them up automatically via `deleteAll(stylePrefix(brandId, styleId))`.
- **Structured `style_id` on conversions & carousels:** Add nullable `style_id TEXT REFERENCES carousel_style(id) ON DELETE SET NULL` to `video_conversion` and `carousel`. `convertPost` and `generateCarousel` accept optional `styleId` alongside `message` (and `StylePicker` sends both). Existing free-text `message`-only flows keep working: if `styleId` was not passed upfront, `CarouselWorkflow` also captures the `styleId` the model loads via `get_style(styleId)`.

### How generation honors pinned slides

**Core rule: Deterministic server insertion, never LLM markup copying.**
Asking an LLM to transcribe inline SVG/HTML from a style wastes tokens and risks subtle drift or broken paths. Instead:

1. **Video-to-carousel (`CarouselWorkflow`, `src/server/carousel/carousel-workflow.ts` + `draft-agent.ts`):**
   - Load the style's `prepend` and `append` templates (from `carousel.styleId`, or captured when `get_style(styleId)` runs in `takeTurn`).
   - In `styleParts()` (`src/server/carousel/draft-agent.ts:220-230`), append a clear instruction block listing each auto-pinned slide by name, placement, and text summary (plus its rendered preview if available):
     > *"This style automatically inserts 1 pinned slide verbatim: [append] 'Glendy CTA' ('This carousel was created + posted via glendy.ai'). Do not design a closing CTA slide or repeat this message; write up to 7 content slides that lead smoothly into it."*
   - In `saveDraft()` (`src/server/carousel/carousel-workflow.ts:223-234`), right before `writeDraft()`:
     - Materialize any `prepend` templates and `append` templates into `Slide`s for `(target.brandId, target.conversionId, aspect)` using the **exact same photo-copy + fresh-id helpers** as `importFrames`.
     - Assemble `finalSlides = [...prepended, ...generatedSlides, ...appended]`.
     - Verify `docBytes <= MAX_DOC_BYTES`; if a borderline draft exceeds 256 KiB only because of pinned slides, log and keep pinned slides prioritized (or trim optional whitespace in generated HTML — in practice an 8-slide draft is ~35–70 KiB, far below 256 KiB).
2. **Styled scratch carousel (`create_carousel` with `styleId` → `createStyledScratchCarousel`, `src/server/carousel/scratch.ts`):**
   - After `createScratchCarousel` creates the blank draft, immediately import all `prepend` and `append` templates onto the board/strip in one `applyPlannedCarouselOps` revision (with a deterministic `batchId = uuidFrom('${id}.style-pins')` so retries are idempotent).
   - Tell `askGlendy`'s opening prompt (`scratchStyleRequest`):
     > *"This style's pinned slides are already placed on the carousel: Slide N (`sl_…`, 'Glendy CTA', pinned last). Keep them verbatim in place — build the remaining slides around them and do not recreate them."*
   - Because the board-chat agent also has `import_frames`, it can pull any `'library'` template from the style on demand too.

### Per-episode variables (e.g., `"Part 2 of 7"`)

**v1 (no new template syntax):**
Because every imported or auto-pinned slide is a normal **copy** on the target carousel, its `TextLayer`s and `HtmlLayer` text slots (`extractHtmlTextSlots` / `setHtmlTextSlot` in `src/lib/html-layer.ts`) are immediately editable by hand (double-click in the editor) or by an agent (`update_frame` with `html.setText`). For static CTAs like Thomas's *"This carousel was created + posted via glendy.ai"*, nothing more is needed.

**Phase 3 (lightweight `{{variable}}` tokens):**
When creators want recurring dynamic text such as `Part {{episode|1}} of {{total|7}}` or `{{cta_keyword|AI}}`:
- **Syntax:** `{{name}}` or `{{name|default}}` inside `TextLayer.text` and text nodes of `HtmlLayer.html` (never inside tag names, attributes, or inline CSS).
- **Safe substitution:** Reuse `src/lib/html-layer.ts`'s tokenizer and `escapeHtmlText` so substituted values are strictly plain text and can never inject HTML/SVG markup or break inline SVGs.
- **Manual import:** If any selected slide/template contains `{{…}}` tokens, the import dialog renders one inline `INPUT` pill per unique variable (pre-filled with its default) right above the **Import** button.
- **Automated generation:** `styleParts()` lists the pinned slide's variable names and defaults (`{ episode: "1", total: "7" }`). `finish` in `draft-agent.ts` accepts an optional `pinnedValues?: Record<string, string>` map; `saveDraft()` substitutes those escaped values into the verbatim pinned slide. Missing values fall back to the declared default (or leave the placeholder visible for the creator to edit rather than rendering blank).

---

## 4. UX for the Manual Board Feature (built)

Design follows `AGENTS.md`: the primitives from `src/components/ui.tsx`, minimal copy, no native `<select>`, `motion-safe:` only.

### Entry point: the Carousels rail panel

`CarouselsPanel` (`src/components/carousel-editor/carousels-panel.tsx`) is a rail tool after Uploads in `DraftEditor`'s `tools` (`src/components/carousel-editor/editor.tsx`) and a **Carousels** button in the phone dock's tall sheet. Everything happens inside the panel, so the board stays in view. It looks and behaves like the Uploads panel.

```text
+---------------------------+      +---------------------------+
| Carousels                 |      | Carousels                 |
| ( Search your carousels ) |      | ‹ All carousels           |
|                           |      | AI-Native Dev — Part 1    |
| [s1][s2][s3]              |      | [ 2 ] [   ] [ 1 ]         |   <- three across, numbered in pick order
| AI-Native Dev — Part 1    | ---> | On the board              |
| 3 slides · edited 2h ago  |      | [   ] [   ]               |
|                           |      |---------------------------|
| [s1][s2][s3]              |      | [x] Also add to the end   |
| 5 MCP Tricks              |      |     of Final Carousel     |
| 6 slides · edited 1d ago  |      | (  Import 2 slides  )     |
+---------------------------+      +---------------------------+
```

- **List:** the brand's draft carousels other than this one, newest first, from `fetchCarousels({ brandId, limit: 100, previews: 3 })`: the first three slides, the title, the slide count and when it was last edited. The search box filters titles as you type. Empty, no-match and load-failed (with **Try again**) states.
- **Drill-down:** a click opens the carousel inside the panel, with **‹ All carousels** to go back. `fetchCarousel` loads its document, so the thumbnails are live `CarouselSlide`s, not exports: its Final Carousel slides, then its board frames under **On the board**.
- **Pick:** a click toggles a slide. Picked tiles get a `brand-500` ring and a numbered `brand-600` badge in pick order; unpicking renumbers the rest.
- **Import:** the sticky footer has **Also add to the end of Final Carousel** (on by default) and **Import N slides**. After the import, `sync.resync` shows the new document, the first copy is focused, and the dark toast says `Imported N slides` with **Undo**. The panel stays open on the same carousel.
- **Drag:** a tile drags as `FRAME_DRAG` (`{ sourceCarouselId, frameId }`). Dropped on the board (`Workspace`'s `onDropFrame`), it becomes a board frame centered under the pointer.
- **Retries:** the panel keeps one `batchId` per pick, so retrying after a dropped answer imports once.
- **Errors:** `IMPORT_COPY` in `editor.tsx` maps each `ImportFramesError` to copy, shown inline in the panel footer (or in the red notice after a drop).

## 5. Tool API (MCP + Board-Chat Agent + Shared Server Operation)

### Headless-first shared operation (built)

`importFrames(actor, input)` in `src/server/carousel/import-frames.ts` is the one operation. Every adapter calls it:

```text
Web UI (Carousels panel) ──► importCarouselFrames (src/server/carousel/functions.ts) ──┐
MCP client               ──► import_frames tool  (TOOLS, src/server/carousel/tools.ts) ─┼─► importFrames()
Board chat agent         ──► runChatCall         (src/server/carousel/takes.ts)        ──┘
```

Steps:

1. Parse `importFramesInput`. Exactly one of `frameIds` or `slides`; `afterSlideId` only with `addToCarousel`.
2. A `batchId` that already landed answers from its revision (`landedFrames`, now exported from `carousels.ts`), without reading the source or copying photos.
3. Both carousels must be the actor's drafts in the same brand (`ownedDraft` on each, then `brandId` equal). A source in another brand, or one that is not the actor's, is `source_not_found`.
4. Pick the frames: by id (slides or board frames, never `bd_board000`), or by the slide number `get_carousel` gives (`finalSlots`).
5. Bring the photos (`importPhotos`), then deep-copy each frame with `copySlide`: `cloneSlide`'s fresh `sl_`/`ly_` ids, `PhotoLayer.photoId` and every `<img src="photo:ph_…">` in html layers rewritten.
6. Plan the ops inside `applyPlannedCarouselOps`, so a write race re-plans against the latest document: `pool.add` at free board space (or at `x`/`y`, flowing right by 1.2 frame widths), or with `addToCarousel` `slide.add` after `afterSlideId` (default the last slide) through `frameSequenceOps`. One revision, so one undo removes every copy.

The result is `{ ok: true, revision, frameIds, copiedPhotos, doc }` or `{ ok: false, error }`. The tool drops `doc`; the web adapter uses it to resync the editor.

### Shared tool: `import_frames` (in `TOOLS`, `src/server/carousel/tools.ts`)

Adding `import_frames` to `TOOLS` gives it to both MCP clients and the board chat agent. `protocol.test.ts` keeps the parity check and gains the verb `import`. `CAROUSEL_TOOL_META`: `{ cost: 'free', annotations: { idempotentHint: true, openWorldHint: false } }`.

```ts
export const importFramesInput = z.object({
  carouselId: z.string().min(1),           // the target; the board chat fills in the open carousel
  batchId: z.uuid(),                       // optional on the tool, which makes one
  sourceCarouselId: z.string().min(1),     // never named carouselId, so the chat's forced carouselId can't redirect it
  frameIds: z.array(Id).min(1).max(50).optional(),
  slides: z.array(z.number().int().min(1)).min(1).max(50).optional(),
  addToCarousel: z.boolean().default(false),
  afterSlideId: Id.optional(),
  x: z.number().optional(),
  y: z.number().optional(),
})

type ImportFramesError =
  | 'invalid_input' | 'not_found' | 'not_draft'
  | 'source_not_found' | 'source_not_draft'
  | 'frame_not_found' | 'slide_not_found'   // a source frame, or afterSlideId on the target
  | 'photo_missing' | 'doc_too_large' | 'invalid_op'
```

### Board-chat agent discovery (built)

- **`list_carousels` moved from `MCP_ONLY_TOOLS` into `TOOLS`.** It takes `carouselId` (that carousel's brand) or `brandId`, and an optional title `query`. In the board chat the `carouselId` is filled with the open carousel, so the list is always that brand's. MCP clients still call it with `brandId` or nothing, as before.
- **`get_carousel` and `get_frame` may read another carousel of the brand in the chat.** `READS_ANY_CAROUSEL` in `ask-agent.ts` keeps `carouselId` in their chat schemas, optional. `runChatCall` passes a named `carouselId` through only for those two tools and only when `owned(...).brandId === run.brandId`; otherwise the call answers `not_found`. Every other tool, including `import_frames`, still gets `carouselId: run.carouselId` forced, so the chat writes only to the open carousel.
- `ASK_SYSTEM` says to find another carousel with `list_carousels`, read it with `get_carousel` or `get_frame`, and copy with `import_frames`.

### Phase 2 style tool extensions (building on PR #212)

Extend `editStyleInput` (`src/server/styles/edit.ts` from PR #212) and `getStyle` (`src/server/styles/styles.ts`) rather than multiplying tools:

- **`update_style` (`editStyleInput`) gains:**
  - `pinSlides`: `Array<{ carouselId: string; frameId?: Id; slide?: number; name: string; placement: 'prepend' | 'append' | 'library' }>` (max 10; snapshots the slide + copies its photos into `carousel_style_template`).
  - `unpinSlideIds`: `string[]` (removes `carousel_style_template` rows and their R2 prefix).
- **`get_style` (`StyleView`) gains:**
  - `pinnedSlides: Array<{ id: string; name: string; placement: 'prepend' | 'append' | 'library'; aspect: Aspect; ordinal: number; sourceCarouselId: string | null }>` (and includes their previews in `references`).
- **`convert_post` and `generate_carousel`** gain optional `styleId: z.string().min(1).optional()` so MCP clients and the web UI can bind a style structurally (not only via free-text `message`).

---

## 6. Edge Cases

### Cross-brand imports

- **v1 policy: Disallowed (same brand only).** `importFrames` checks `source.brandId === target.brandId` (in addition to `brand.ownerUserId === actor.userId`), returning `{ ok: false, error: 'source_not_found' }` if mismatched — consistent with `saveCarouselToStyles` (`src/server/styles/made-carousels.ts:75`) and `usePhotoForCarousel` (`src/server/carousel/library-photos.ts:39`).
- **Rationale:** Protects multi-brand / manager accounts from accidentally leaking one client's logos or photos into another brand, and keeps `brand_asset` re-linking valid.
- **Future path:** If Thomas later wants cross-brand template sharing for the same user, relax the brand check and treat source `'library'` photos as `'import'` (with `asset_id = null`) when `source.brandId !== target.brandId`.

### Deleted source carousels, slides, or photos

- **Deleted before import:** Returns `source_not_found` (carousel gone), `source_not_draft` (not ready), or `frame_not_found` (slide removed since last read).
- **Deleted mid-import (race):** If a source `carousel_photo` disappears from R2 before copy finishes, abort before committing any op to `target`, delete any newly written R2 objects from this call, and return `photo_missing`. Target board stays clean.
- **Deleted after import:** Zero impact on the target carousel (deep copy + owned `carousel_photo` rows) or on style-pinned templates (`carousel_style_template` snapshot + `source_carousel_id ON DELETE SET NULL`).

### Aspect-ratio mismatch (`4:5` vs `1:1` vs `9:16`)

**Decision: import as-is.** Coordinates copy unchanged whatever the two aspects are. A frame from a taller carousel is cropped at the bottom, and one from a shorter carousel leaves empty space. The agent resizes layers only when the creator asks, with `update_frame`. There is no `aspectMode` and no fit math.

### Very large boards & `MAX_DOC_BYTES`

- **Doc size:** `applyAll` enforces `MAX_DOC_BYTES = 256 * 1024`. `importFrames` checks `docBytes(nextDoc) > MAX_DOC_BYTES` and returns a clean `{ ok: false, error: 'doc_too_large' }` instead of an opaque `invalid_op`.
- **Op count cap:** `applyCarouselOps` caps `ops` at 200. Appending imported slides to the **end** of `doc.slides` (`after: lastSlide.id`) shifts zero existing slide indices, so `frameSequenceOps` emits zero extra `frame.place` ops. Inserting into the middle (`afterSlideId`) of a huge unpinned board could otherwise generate >200 pin ops; cap `import_frames` at 50 frames per call, and when `afterSlideId` is used on a board with many unpinned slides, skip `applyCarouselOps`'s 200-op input cap by calling `applyPlannedCarouselOps` directly (which has no 200-op limit, only `MAX_DOC_BYTES`).
- **UI rendering:** In the Import dialog, render `doc.slides` first and keep `doc.board.pool` collapsed behind a `Board frames (N)` disclosure toggle so a 60-frame source board doesn't mount 60 heavy SVG canvases eagerly.

### D1 100-bound-variable limit (PR #211)

D1 caps any single SQL statement at **100 bound parameters**. `src/server/carousel/photos.ts:26-38` (`conversionPhotos`) already chunks `inArray(carouselPhoto.id, chunk)` by 99 ids. `importFrames` must apply the same rule to **every** batch query:

| Query | Extra params | Max `inArray` chunk size |
| --- | --- | --- |
| Read source `carousel_photo` metadata (`conversion_id = ? AND id IN (...)`) | 1 | **99** |
| Check existing `library` copies in target (`conversion_id = ? AND origin = 'library' AND asset_id IN (...)`) | 2 | **98** |
| Check `brand_asset` readiness (`brand_id = ? AND kind = 'photo' AND status = 'ready' AND id IN (...)`) | 3 | **97** |
| Check existing `import` copies in target (`conversion_id = ? AND origin = 'import' AND from_photo_id IN (...)`) | 2 | **98** |
| Insert new `carousel_photo` rows (9–10 bound cols per row) | — | **1 row per `INSERT ... ON CONFLICT DO NOTHING`** (never a single >10-row multi-value `INSERT`) |

Also check `styleSnapshot()` (`src/server/styles/styles.ts:420,428`) when adding template photo reads in Phase 2 so it chunks `inArray` cleanly too.

### Permissions, billing, and revision history

- **Ownership:** Both source and destination ownership are verified against `brand.ownerUserId === actor.userId` (and `source.brandId === target.brandId`).
- **MCP quota & billing:** `import_frames` has `cost: 'free'` (no server AI model call); MCP calls still flow through `executeMcpTool` and `admitAgentCall`.
- **Revisions & live sync:** Lands as one atomic `carousel_revision` via `applyPlannedCarouselOps`, broadcasts `notifyCarousel` with `touchedFrameIds` and `liveActorOf(actor, via)` (showing the agent's live pointer on open browser tabs), appears in `list_carousel_revisions`, and undoes/redoes cleanly in one step.

---

## 7. Phased Plan

### Phase 1 — Core cross-carousel frame import (built)

- **Schema:** migration `0066_carousel_photo_import.sql` adds the `import` value to `photo_origin` and the partial unique index `carousel_photo_import_unique` on `(conversion_id, from_photo_id) WHERE origin = 'import'`.
- **Server:** `importFrames` in `src/server/carousel/import-frames.ts`; the web adapter `importCarouselFrames` in `functions.ts`; `listCarousels` gains `query` and `previews`.
- **Tools:** `import_frames` and `list_carousels` in `TOOLS`; same-brand `get_carousel` / `get_frame` reads in the board chat.
- **Web UI:** the Carousels rail panel and phone sheet, and frame drops on the board.
- **Tests:** `import-frames.test.ts` (fresh ids, the CTA html kept, photos copied into another conversion and rewritten in photo layers and html, uploads picked again, re-import reuses copies, 130 photos across D1-sized chunks, cross-brand and cross-user refused, a retried batch, undo and redo), the tool and `list_carousels` scope, `protocol.test.ts` parity, and a board-chat test in `takes.test.ts` (reads a same-brand carousel, is refused another brand's, writes only to the open one).
- **End to end:** `npm run verify:import-frames` drives MCP and the editor against a fresh local Worker.

### Phase 2 — Style-level pinned slides & automatic generation reuse

**Goal:** Pin the Glendy CTA slide inside the **YATB** style once; every `convert_post` and styled `create_carousel({ styleId })` automatically appends it verbatim.

- **Schema:** Migration adding `style_template_placement`, `carousel_style_template`, `carousel_style_template_photo`, and nullable `style_id` FK on `video_conversion` and `carousel`.
- **Server & MCP:** `src/server/styles/templates.ts` (`pinStyleSlide`, `unpinStyleSlide`, `listStyleTemplates`); wire into PR #212's `editStyle` (`update_style`), `getStyle`, `styleSnapshot`, and `importFrames({ styleId, templateIds })`. Add optional `styleId` to `convertPostInput` and `generateCarouselInput`.
- **Generation:** Deterministic `prepend`/`append` insertion in `CarouselWorkflow.saveDraft()` and `createStyledScratchCarousel`, plus prompt instructions telling both agents not to recreate pinned slides.
- **Web UI:** **Pinned slides** section + slide Pin action on `/styles/$styleId`, **Pin to style…** in the editor inspector, and **From style** tab in the board Import dialog.
- **Rough effort:** ~4–6 days.

### Phase 3 — Per-episode template variables & polish

**Goal:** Support dynamic per-episode copy (e.g. `"Part 2 of 7"`) inside verbatim pinned slides without losing pixel-perfect layout.

- **Pure helper:** `extractTemplateVars` / `applyTemplateVars` built on `src/lib/html-layer.ts`'s tokenizer + `escapeHtmlText`.
- **UI & Generation:** Inline variable inputs in the Import dialog; `pinnedValues` on `import_frames` and draft `finish`.
- **Optional:** Cross-brand import for same-user brands; explicit *"Refresh from source carousel"* button on `/styles/$styleId` pinned slides.
- **Rough effort:** ~2–4 days.

### Risks & mitigations

| Risk | Mitigation |
| --- | --- |
| Orphaned R2 files if `importFrames` fails mid-copy or loses a race | Track newly written R2 keys per call; delete them on error or conflict-loss (same pattern as `framePhotos` and `usePhotoForCarousel`). |
| Draft model ignores prompt and writes a duplicate CTA before the auto-appended pinned slide (Phase 2) | Include the pinned slide's preview + text summary in `get_style` output and explicitly reduce the instructed content-slide cap (`MAX_DRAFT_SLIDES - pinnedCount`). |
| Board-chat agent accidentally mutates another carousel once cross-carousel reads are enabled | Keep `carouselId` stripped from `FILLED` and force-injected to `run.carouselId` on **all** write tools; allow explicit same-brand `carouselId` only on read-only `get_carousel` and `get_frame`. |
| Merge conflicts with unmerged PR #212 (`feat/mcp-style-editing`) | Phase 1 has zero dependency on PR #212 (`import_frames` lives in `src/server/carousel/`). Phase 2 layers cleanly onto PR #212's `editStyle` once merged. |

---

## Answered questions

1. **Same-brand only for v1?** Yes.
2. **Default aspect-ratio behavior?** Neither fit nor scale: import as-is.
3. **Pinned slides on a style, snapshot or live link?** Copies, never live links (phase 2 is not built).
4. **Board-chat cross-carousel scope?** The board chat reads other same-brand carousels, read-only.
5. **Phase sequencing?** Phase 1 ships alone, with a rail panel instead of the `SlideLayoutDialog` entry point.
