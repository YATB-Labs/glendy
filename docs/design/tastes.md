# Tastes

A **taste** is a saved style a creator wants their carousels to have. It has a name, a few **skills** that say in words what makes the style (tone, layout, typography, color, do's and don'ts), and up to 20 **reference slides**: screenshots of carousels or single slides they love. A creator can keep several tastes and mark one as their go-to.

This round designs creating and managing tastes, and the data they are stored as. A follow-up passes the chosen taste into [carousel generation](carousel-editor.md#how-the-draft-is-written) for the first draft. Nothing here changes generation.

- Prototype: `/dev/tastes` in a dev build (`src/routes/dev.tastes.tsx`). Fake data, no server calls. `?screen=` picks a screen; a switcher sits in the bottom-right corner on desktop.
- Screenshots: [`docs/design/tastes/`](tastes/), every screen at 1280px (`desktop-*`) and 390px (`phone-*`).

## Scope

| | This design | Follow-up |
| --- | --- | --- |
| Tastes | Create, edit, list, delete, go-to taste | Duplicate a taste, share a taste between brands |
| Skills | Named text blocks, 6 suggested names plus your own | Glendy suggests skills by reading the reference slides |
| Reference slides | Upload, reorder, remove, up to 20 | A note per slide ("love the hook type"), import a whole carousel from a link |
| Carousel creation | A mocked taste picker on `/carousels/new` | The picker is wired: the taste goes into the draft prompt, and the carousel keeps a snapshot of it |

## Recommendation: skills as named blocks, not one text field

A taste's guidance is a list of **skills**. A skill has a short name and plain text. It is not one big rich-text field.

- **Blank pages are hard.** Six suggested names (Tone, Layout, Typography, Color, Hook, Do's and don'ts) appear as chips on a new taste, each with an example placeholder. A creator who only knows "I want it cozy" can add Tone and type one line.
- **One idea per block reads better to a model.** The follow-up turns the skills into prompt text as headed sections (`## Tone`, `## Layout`). Named blocks give the model labeled guidance, not one paragraph where a color rule hides in a tone rule.
- **A headless client can edit one.** An agent asked to make the tone spicier replaces the Tone skill and leaves the rest alone.
- **Plain text, no formatting.** Rich text adds an editor dependency and markup that the model doesn't need. Line breaks are kept.

One field is simpler to build. The cost of blocks is a little more UI, which the suggested chips pay back on the first visit.

## Where tastes live

A sidebar entry, **Tastes** at `/tastes`, after Video to carousel. `NAV` in `src/routes/_app.tsx` gains `{ label: 'Tastes', to: '/tastes' }`.

- A taste belongs to the brand, not to one conversion, and later features (captions, publish) can use it too. Tucking it inside Video to carousel would hide it.
- The picker on `/carousels/new` links to **New taste**, so a creator can find tastes from the place they need one.
- On phones, four entries overflow the nav row, and "Video to carousel" wraps to two lines. The row already scrolls horizontally. Renaming that entry to "Carousels" (video-to-carousel open question 9) fixes the wrap.

## Flows, screen by screen

Routes are files under `src/routes/_app/`: `tastes.index.tsx` (`/tastes`), `tastes.new.tsx` (`/tastes/new`), `tastes.$tasteId.tsx` (`/tastes/$tasteId`).

### 1. Empty state (`/tastes`, no tastes)

![Empty state, desktop](tastes/desktop-list-empty.png)

The mascot (happy), "What's your taste?", one sentence, and **New taste**. Same dashed panel as the Video to carousel empty state.

> Show glendy the slides you wish you'd made and say what you love about them. Your first drafts start out looking like you.

### 2. Library (`/tastes`)

![Library, desktop](tastes/desktop-list.png)

- A grid of `CARD`s, 3 across on desktop, 1 on phones, most recently edited first.
- Each card shows its first three reference slides **fanned like a hand of cards**. On hover the fan opens a little more (`motion-safe:` only). This is the page's one moment of whimsy.
- Under the fan: the title, a **Go-to** pill on the go-to taste, and "4 skills · 6 slides · edited 2 days ago".
- An empty taste (no skills with text, no slides) shows a dashed placeholder with a grey mascot and "Empty so far. Add a slide or a skill." It stays listed so the creator can finish or delete it.
- The whole card links to the taste. **New taste** sits top right.

### 3. Create (`/tastes/new`)

![New taste, desktop](tastes/desktop-new.png)

The same page as edit, with nothing in it yet:

- The title is a large inline field with the placeholder "Name this taste".
- **Slides you love** is one big drop zone: "Drop slides you love, or choose files, or paste a screenshot".
- **Skills** shows the six suggested chips and **Your own skill**.

**Nothing is saved until the creator adds something.** The first title keystroke, dropped image or skill text creates the taste. The URL then replaces itself with `/tastes/$tasteId`, and the page autosaves from then on, like the carousel editor. Under the title the page says "Starts saving once you add something", then "Saving…" and "Saved". There is no Save button. Leaving an untouched `/tastes/new` leaves no row behind.

If the first thing added is an image, the taste is created as "Untitled taste" and the title field stays empty with its placeholder. The creator can name it any time.

### 4. Edit (`/tastes/$tasteId`)

![Edit, desktop](tastes/desktop-edit.png)

- **Header:** ← Tastes, the inline title, the save state, **★ Go-to taste** (a toggle), and **Delete**.
- **Slides you love:** a grid of 4:5 tiles, 6 across on desktop and 3 on phones, with a "6 of 20" count. The first tile has a **Cover** pill, because it fronts the library card and the picker. A dashed **Add slides** tile ends the grid.
- **Skills:** cards in two columns on desktop and one on phones. Each has an editable name, an ✕ to remove it, and a textarea. **Add a skill** opens a menu of the suggested names; ones already added are greyed with "Added", and **Blank skill** starts an unnamed one.

![Add a skill menu](tastes/desktop-add-skill.png)

Slides come first because dropping screenshots is the easiest way to start. Skills follow and say why those slides work.

### 5. Delete

![Delete confirmation, phone](tastes/phone-delete.png)

**Delete** opens an inline confirmation at the top of the page, like the "Your video is prepped" card's delete:

> **Delete "Cozy explainer"?** Its 6 reference slides and 4 skills go with it. Carousels you already made with this taste keep their look.
> [Keep it] [Delete taste]

Deleting returns to `/tastes`. The mascot shows `mood="error"` on desktop only. A deleted go-to taste leaves no go-to; nothing is promoted in its place.

### 6. Picking a taste during carousel creation (mock only)

![Picker open, desktop](tastes/desktop-picker-open.png)

On `/carousels/new`, the selection panel gains a **Taste** control above **Convert to carousel**:

- A pill showing the chosen taste's mini fan and name, with a chevron. It opens a listbox (a popover on desktop, a bottom sheet on phones).
- The first option is **glendy's call**: "No taste. glendy picks a style from the video." Then every taste with its fan and summary, the go-to marked. Empty tastes are listed but disabled with "Empty. Add a slide or a skill first." **New taste** ends the list.
- The go-to taste is preselected. With no go-to, glendy's call is preselected. The choice goes in the URL (`?post=…&taste=…`), like the selected post.
- The hint under the button becomes "glendy writes the draft in your "Cozy explainer" style."

![Picker sheet, phone](tastes/phone-picker-open.png)

Generation starts by itself when the conversion is ready, so the taste has to be chosen at convert time. The follow-up stores it on the conversion (see "Handing off to generation").

## Reference slide upload

| | |
| --- | --- |
| Ways in | Drop on the drop zone or anywhere on the slides section, **choose files** (multi-select), or paste (⌘V / Ctrl+V) anywhere on the page |
| Types | JPEG, PNG, WebP. GIFs, HEIC and video are refused with a reason |
| Size | Up to 10 MB a file. Longest side up to 4096 px kept as is; larger images are scaled down on upload |
| Count | 20 a taste. The counter reads "6 of 20" and turns brand-blue at 20 |
| Order | Drag a tile to move it. Keyboard and screen readers get **← Earlier** and **Later →** buttons when a tile has focus. The first tile is the cover |
| Remove | ✕ on each tile: on hover or focus on desktop, always shown on touch. No confirmation; it is the creator's own screenshot and they still have it |
| Progress | Each file gets its tile right away at 50% opacity, with a progress bar. Uploads run three at a time |
| Failure | The tile shows "Upload failed" and **Retry**. Removing it cancels |

**Dragging files over the page** turns the drop zone blue and the mascot happy: "Ooh, let go!". Over a grid with slides already in it, the grid gets a blue ring and "Let go to add 3 slides".

![Dragging files over an empty taste](tastes/desktop-drag.png)

**Reordering** lifts the tile with a ring, a slight tilt and a shadow (`motion-safe:` only). The others slide apart.

![Reordering, desktop](tastes/desktop-reorder.png)

## Validation and edge cases

![Errors, phone](tastes/phone-errors.png)

| Case | Behavior and copy |
| --- | --- |
| Title empty | Allowed while editing. Saved as "Untitled taste" |
| Title over 60 characters | The field stops at 60 |
| Title already used by another taste in the brand (case-insensitive) | Red under the title: "You already have a taste called "Bold hot takes". Pick another name." The previous title stays saved until the new one is free. Error code `title_taken` |
| Wrong file type | Grouped in one alert under the grid, one line per file: "IMG_2210.HEIC: glendy reads JPEG, PNG and WebP. Export it as a JPEG and drop it again." |
| File over 10 MB | "whole-deck.png is 14 MB. The limit is 10 MB a slide." |
| Image smaller than 320 px on its short side | Accepted with a note on the tile: "Tiny! glendy may not see much in this one." |
| Dropping more than fit | The first files up to 20 are added in drop order. The rest are listed: "3 slides didn't fit. A taste holds 20." |
| At 20 | The Add tile is gone, and drops are refused. "That's 20, a full mood board. Remove one to make room for another." |
| Upload fails | The tile shows **Retry**. A retry with the same image id never makes a second row |
| Leaving with uploads in flight | The browser's leave-page prompt. Finished uploads are already saved |
| Skill with a name but no text | Kept while editing; ignored by the picker and the prompt |
| Skill text over 2,000 characters | The textarea stops at 2,000. A counter appears past 1,800 |
| More than 12 skills | **Add a skill** is disabled: "12 skills is plenty. Fold a couple together." |
| Two skills with the same name | Allowed. Names are labels, not keys |
| More than 50 tastes in a brand | **New taste** is disabled with "50 tastes is the most a brand can keep." `too_many_tastes` |
| Two tabs editing one taste | Each field saves on its own (title, one skill, slide order), so edits to different fields both land. The same field is last write wins |
| Taste deleted in another tab | The editor shows "This taste was deleted." with a link back to Tastes. Its pending saves return `not_found` |
| Empty taste in the picker | Listed, disabled, with the reason |
| Go-to taste deleted | No go-to. The picker falls back to glendy's call |

![At the 20-slide limit](tastes/desktop-limit.png)

## Copy

Glendy is written lowercase, "glendy", everywhere in copy, as `siteConfig.name` already is. The rest is sentence case, like the existing app. Whimsy goes in at most one place a screen: the empty state, the drag-over, the limit note.

| Where | Copy |
| --- | --- |
| Sidebar | Tastes |
| Page subtitle | Styles glendy follows when it writes your first draft. |
| Empty state | **What's your taste?** Show glendy the slides you wish you'd made and say what you love about them. Your first drafts start out looking like you. |
| Primary button | New taste |
| Empty taste card | Empty so far. Add a slide or a skill. |
| Title placeholder | Name this taste |
| Save state | Starts saving once you add something · Saving… · Saved · Couldn't save. Retrying… |
| Slides heading | Slides you love |
| Slides help | Screenshots of carousels or single slides. Drag to reorder; the first one is the cover. |
| Drop zone | **Drop slides you love** or choose files, or paste a screenshot. JPEG, PNG or WebP, up to 10 MB each, 20 in all. |
| Drag over | Ooh, let go! · Let go to add 3 slides |
| Skills heading | Skills |
| Skills help | Say what makes it yours. One skill per idea: tone, layout, type, color, anything. |
| Blank skill placeholder | Describe it the way you'd brief a designer. |
| Go-to | ★ Go-to taste |
| Picker default | glendy's call · No taste. glendy picks a style from the video. |
| Picker hint | glendy writes the draft in your "{title}" style. |
| Delete | Delete "{title}"? Its {n} reference slides and {m} skills go with it. Carousels you already made with this taste keep their look. · Keep it · Delete taste |

Suggested skill placeholders:

| Skill | Placeholder |
| --- | --- |
| Tone | e.g. Talk like a friend texting you. Short sentences, no corporate words. |
| Layout | e.g. One big idea per slide. Text in the top third, photo breathing below. |
| Typography | e.g. Heavy sans, all lowercase, 12 words max per slide. |
| Color | e.g. Cream backgrounds and one pop of tomato red. Never neon. |
| Hook | e.g. Slide 1 is a bold claim or a question. Never "in this post". |
| Do's and don'ts | e.g. Do: end with a question. Don't: emojis or hashtags on slides. |

## Data model (D1)

Two tables. Tastes belong to the **brand**, like conversions and carousels, so every operation checks ownership through `requireBrand`. The brief suggested `user_id`; brand scope matches the rest of the app and keeps a manager's tastes for each client separate. `created_by_user_id` still records who made it.

```
brand 1──* taste 1──* taste_image
```

### `taste`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `brand_id` | text fk `brand` cascade | Ownership |
| `created_by_user_id` | text fk `user` | |
| `title` | text | 1 to 60 characters, trimmed. "Untitled taste" when created without one |
| `title_key` | text | `lower(trim(title))`, for the uniqueness check |
| `skills` | json | `[{ id, name, body }]`, zod-checked on read. Up to 12; name up to 40 characters, body up to 2,000 |
| `is_go_to` | bool | At most one a brand, by a partial unique index |
| `created_at`, `updated_at` | ms | `updated_at` moves on any change, including images, and orders the library |

- Unique `(brand_id, title_key)`. Unique `(brand_id) WHERE is_go_to = 1`. Index `(brand_id, updated_at)`.
- **Skills live in one JSON column, not a table.** Every reader loads every skill of a taste, nothing queries one skill across tastes, and 12 × 2,000 characters is about 24 KB, far below D1's row limit. The same reasoning put transcript segments in `video_transcript.segments`. Each skill keeps a stable `id`, so `updateSkill` can replace one without touching the rest.
- No status column. "Empty" (no skill with text and no image) is computed, not stored.

### `taste_image`

A reference slide. A row exists only once its bytes are in R2, like `post_asset`, so it has no status.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | Generated by the client before upload, so a retried upload is the same row |
| `taste_id` | text fk `taste` cascade | |
| `r2_key` | text unique | `brands/{brandId}/tastes/{tasteId}/{imageId}.{ext}` |
| `position` | real | Fractional index: moving a tile writes one row, between its new neighbors. Ordered ascending |
| `content_type`, `size_bytes` | text, int | From the upload |
| `width`, `height` | int | Read from the image header on upload (`src/lib/jpeg.ts` already reads JPEG sizes) |
| `original_name` | text | For the error list and support |
| `created_at` | ms | |

- Index `(taste_id, position)`. At most 20 rows a taste, checked by `addTasteImage`.
- A float `position` instead of an integer `order` keeps a drag to one write. When two neighbors get too close, `moveTasteImage` renumbers the taste's rows, which is at most 20 writes.
- The follow-up adds `note` (text, null) for "what I love about this one", which the model reads beside the image.

### R2 layout (`MEDIA` bucket)

```
brands/{brandId}/tastes/{tasteId}/{imageId}.{jpg|png|webp}
```

Under the brand prefix, so deleting a brand or a taste is one prefix delete. Bytes reach the browser only through `/api/tastes/$tasteId/images/$imageId`, which checks ownership through an operation, as the conversion asset route does.

## Operations (headless)

Every operation takes `actor: { userId }`, parses a zod input, checks the brand, and returns `{ ok: true, … } | { ok: false, error }`. Each user action in the UI is one of these. The UI never reaches D1 or R2 any other way.

| Operation | Input | Result | Errors |
| --- | --- | --- | --- |
| `listTastes` | `brandId?` | `TasteView[]`, most recently edited first | `not_found` |
| `getTaste` | `tasteId` | `TasteView` with `skills` and `images` | `not_found` |
| `createTaste` | `brandId`, `id` (client-made), `title?`, `skills?` | `TasteView`, `created: boolean` | `not_found`, `title_taken`, `too_many_tastes` |
| `updateTaste` | `tasteId`, `title?`, `isGoTo?` | `TasteView` | `not_found`, `title_taken` |
| `putSkill` | `tasteId`, `skill: { id, name, body }` | `TasteView` (adds or replaces by id) | `not_found`, `too_many_skills` |
| `removeSkill` | `tasteId`, `skillId` | `TasteView` | none (idempotent) |
| `addTasteImage` | `tasteId`, `imageId`, the file | `TasteImageView` | `not_found`, `too_many_images`, `unsupported_type`, `too_large` |
| `moveTasteImage` | `tasteId`, `imageId`, `after: imageId \| null` | `TasteImageView[]` | `not_found` |
| `removeTasteImage` | `tasteId`, `imageId` | `{ ok: true }` | none (idempotent) |
| `deleteTaste` | `tasteId` | `{ ok: true }` | none (idempotent) |
| `getTasteImage` | `tasteId`, `imageId` | The R2 object | `not_found` |

- **Idempotent creates.** `createTaste` and `addTasteImage` take client-made ids, so a double submit or a retried upload returns the existing row with `created: false`.
- **Uploads** go through `POST /api/tastes/$tasteId/images` (a thin adapter over `addTasteImage`) with the image as the body, streamed into R2 before the row is written. At 10 MB a file, the single-request path is enough; Publish's multipart upload is for videos.
- **Setting a go-to** clears the brand's previous go-to in the same batch.
- **Deleting** removes the row (images cascade) and then the R2 prefix.

`TasteView` is `{ id, title, isGoTo, skills, images: { id, width, height, position }[], imageCount, isEmpty, createdAt, updatedAt }`.

## Handing off to generation (the follow-up, not built here)

So the follow-up has no surprises:

- `video_conversion` gains `taste_id` (null for glendy's call), set by `convertPost`. The `CAROUSEL` Workflow reads it when it writes the draft.
- The carousel keeps a **snapshot** of the taste it was made with (title, skills, image keys). Editing or deleting a taste later never changes an existing carousel, which is what the delete copy promises. Image bytes the snapshot names are copied to the carousel's prefix, or the taste's images are kept until no snapshot uses them.
- The prompt gets the skills as headed sections and the reference slides as images after the storyboard, labeled as style references, not content.

## Verification plan for the build

- Unit tests for the skills zod schema, the title uniqueness check, `moveTasteImage`'s fractional positions and renumbering, and the 20-image and 12-skill limits.
- Upload tests for each refusal (`unsupported_type`, `too_large`, `too_many_images`) and for a retried `imageId`.
- Screenshots of every screen at 1280px and 390px in the UI PR, as in this one.

## Delivery

1. This document and the prototype (this PR).
2. Tables, operations and the image route, with tests.
3. The sidebar entry, list, create and edit pages.
4. The picker on `/carousels/new`, then the generation hand-off.

## Open questions for Thomas

1. **Blocks or one field.** This design recommends named skill blocks. Agree, or would you rather start with one text field?
2. **Brand or user.** Tastes belong to the brand here. Should a creator's tastes follow them across brands instead?
3. **Sidebar.** Tastes gets its own entry. Should Video to carousel join the sidebar in the same PR, and be renamed "Carousels" so phones don't wrap?
4. **Go-to taste.** Worth having, or should the picker always start on glendy's call?
5. **Limits.** 20 slides a taste, 10 MB a slide, 12 skills, 50 tastes a brand. Any you want different? 20 images in one prompt costs real tokens; the follow-up may send only the first 8.
6. **Notes on slides.** A short "what I love here" note per reference slide would help the model a lot. Add it now or in the follow-up?
7. **Brand voice.** I read "lowercase glendy voice" as lowercase *glendy* with sentence-case UI, matching the app. Did you mean all-lowercase copy?
8. **Mascot poses.** The design uses the existing `idle`, `happy` and `error` moods. A "chef's kiss" pose for the empty state would be a new brand asset, if you want one.
