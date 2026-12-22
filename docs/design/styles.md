# Styles

A **style** is a saved look a creator wants their carousels to have. It has a name, free-form **instructions** that describe the style in the creator's own words, and up to 20 **reference slides**: screenshots of carousels or single slides they love. A creator can keep several styles. This round covers create, update and delete; nothing else.

This round designs creating and managing styles, and the data they are stored as. A follow-up passes the chosen style into [carousel generation](carousel-editor.md#how-the-draft-is-written) for the first draft. Nothing here changes generation.

- Routes: `/styles` (`src/routes/_app/styles.index.tsx`), `/styles/new` (`styles.new.tsx`) and `/styles/$styleId` (`styles.$styleId.tsx`), with the components in `src/components/styles.tsx`. `node scripts/verify-styles.ts` drives every flow below in Chrome and checks D1 and R2 after each step.
- Screenshots: [`docs/design/styles/`](styles/), every screen at 1280px (`desktop-*`) and 390px (`phone-*`).

## Scope

| | This design | Follow-up |
| --- | --- | --- |
| Styles | Create, edit, list, delete | A default style, duplicate a style, share a style between brands |
| Instructions | One free-form text field | Glendy drafts instructions by reading the reference slides |
| Reference slides | Upload, reorder, remove, up to 20 | A note per slide ("love the hook type"), import a whole carousel from a link |
| Carousel creation | A Style picker beside Convert on `/carousels/new` (see 6), with the full style editor in a dialog for a new style | Choosing a style for later carousels of the same conversion |

## Instructions: one free-form field

A style's guidance is one plain-text field, **Instructions**. The creator writes whatever they want, in any shape: a paragraph, a list, do's and don'ts.

- **Plain text, no formatting.** Line breaks are kept. The follow-up passes the text to the model as is.
- **The placeholder teaches.** An empty field shows an example brief that covers tone, layout, color and hooks, so a creator facing a blank box knows what helps:

  ```
  Describe the style the way you'd brief a designer. For example:

  Talk like a friend texting you. Short sentences, no corporate words.
  One big idea per slide, text in the top third.
  Cream backgrounds with one pop of tomato red.
  Slide 1 is a bold claim or a question. No emojis or hashtags on slides.
  ```

- **Up to 4,000 characters.** A counter appears past 3,600.

## Where styles live

A sidebar entry, **Carousel Styles** at `/styles`, after Video to carousel. `NAV` in `src/routes/_app.tsx` gains `{ label: 'Carousel Styles', to: '/styles' }`.

- A style belongs to the brand, not to one conversion, and later features (captions, publish) can use it too. Tucking it inside Video to carousel would hide it.
- The follow-up picker on `/carousels/new` will link to **New style**, so a creator can find styles from the place they need one.
- On phones, four entries overflow the nav row, and "Video to carousel" wraps to two lines. The row already scrolls horizontally. Renaming that entry to "Carousels" (video-to-carousel open question 9) fixes the wrap.

## Flows, screen by screen

Routes are files under `src/routes/_app/`: `styles.index.tsx` (`/styles`), `styles.new.tsx` (`/styles/new`), `styles.$styleId.tsx` (`/styles/$styleId`).

### 1. Empty state (`/styles`, no styles)

![Empty state, desktop](styles/desktop-list-empty.png)

The mascot (happy), "What's your style?", one sentence, and **New style**. Same dashed panel as the Video to carousel empty state.

> Show Glendy the slides you wish you'd made and say what you love about them. Your first drafts start out looking like you.

### 2. Library (`/styles`)

![Library, desktop](styles/desktop-list.png)

- A grid of `CARD`s, 3 across on desktop, 1 on phones, most recently edited first.
- Each card shows its first three reference slides **fanned like a hand of cards**. On hover the fan opens a little more (`motion-safe:` only). This is the page's one moment of whimsy.
- Under the fan: the title, "6 slides · edited 2 days ago", and the first two lines of the instructions.
- An empty style (no instructions, no slides) shows a dashed placeholder with a grey mascot and "Empty so far. Add a slide or some instructions." It stays listed so the creator can finish or delete it.
- The whole card links to the style. **New style** sits top right.

### 3. Create (`/styles/new`)

![New style, desktop](styles/desktop-new.png)

The same page as edit, with nothing in it yet:

- The title is a large inline field with the placeholder "Name this style".
- **Slides you love** is one big drop zone: "Drop slides you love, or choose files, or paste a screenshot".
- **Instructions** is an empty textarea showing the example brief.

**Nothing is saved until the creator adds something.** The first title keystroke, dropped image or instructions keystroke creates the style. The URL then replaces itself with `/styles/$styleId`, and the page autosaves from then on, like the carousel editor. Under the title the page says "Starts saving once you add something", then "Saving…" and "Saved". There is no Save button. Leaving an untouched `/styles/new` leaves no row behind.

If the first thing added is an image or instructions, the style is created as "Untitled style" and the title field stays empty with its placeholder. The creator can name it any time.

### 4. Edit (`/styles/$styleId`)

![Edit, desktop](styles/desktop-edit.png)

- **Header:** ← Styles, the inline title, the save state, and **Delete**.
- **Slides you love:** a grid of 4:5 tiles, 6 across on desktop and 3 on phones, with a "6 of 20" count. The first tile has a **Cover** pill, because it fronts the library card and the picker. A dashed **Add slides** tile ends the grid.
- **Instructions:** one full-width textarea, 10 rows tall and resizable. Instructions save after a pause in typing and on blur.

- **Made in Glendy:** the carousels saved into the style, each a card with its title, a slide strip, and a menu (Open carousel, Remove from style). A card shows the carousel's newest finished export, so a Download from the editor shows here with no new save. A carousel with no finished export yet shows grey tiles while one draws, and the section polls until it is ready; if the newest export failed it has **Try again**, which draws a fresh export and keeps the slides picked for this style. **Add a carousel** opens a dialog of the brand's finished carousels; picking one saves it with every slide. The Share sheet's **Save as style** tab adds to the same section, into several styles at once ([carousel editor](carousel-editor.md#export-and-download)).

Slides come first because dropping screenshots is the easiest way to start. Instructions follow and say why those slides work.

### 5. Delete

![Delete confirmation, phone](styles/phone-delete.png)

**Delete** opens an inline confirmation at the top of the page, like the "Your video is prepped" card's delete:

> **Delete "Cozy explainer"?** Its 6 reference slides and instructions go with it. Carousels you already made with this style keep their look.
> [Keep it] [Delete style]

Deleting returns to `/styles`. The mascot shows `mood="error"` on desktop only.

A library card's ⋯ menu (top right of its fan) offers **Edit style** and **Delete style…**. Delete swaps the menu for the same confirmation in a popover, focused on **Keep it**; Escape or a click outside closes it. Deleting there keeps the creator on `/styles`.

A starter style's confirmation drops the slide count and says the delete can be undone:

> **Delete "Editorial Spotlight"?** Carousels you already made with it keep their look. It's one of Glendy's starters, so you can add it back anytime from Starter styles.

### 5a. Starter styles

![Starter styles offered on an empty library](styles/starters-empty.png)

A new brand starts with Glendy's five starter styles (Split-Screen Podcast, Editorial Photo Guide, Editorial Spotlight, Scrapbook Editorial, Clean White Breakdown): `saveBrand` adds them when onboarding creates the brand. They are ordinary styles the creator can rename, edit, reorder and delete. Untouched, a card reads "7 slides · glendy starter".

When the brand lacks a starter, because the creator deleted it or the brand predates starters, the library ends with a **Starter styles** shelf: "Ready-made looks from Glendy. Add one, then make it yours." Each missing starter is a card with its three-slide fan, title, slide count and an **Add** pill; the whole card is the button. **Add all N** appears when two or more are missing. Adding lands the style first in the library; a single add outlines it, scrolls it into view and reads "Just added · make it yours". The shelf disappears once nothing is missing.

### 6. Picking a style during carousel creation

On `/carousels/new`, the selection panel has a **Style** picker right above **Convert to carousel** (`ConvertWithStyle` in `src/components/style-picker.tsx`). A post card's **Convert to carousel** on `/posts` opens this page with the account filter and the post selected (`?account=…&post=…`), so both entry points pick a style the same way.

- It's the house `Picker` (`src/components/ui.tsx`), not a native select. The options are **None**, then every style with its cover thumbnail and a detail line (counts and the start of its instructions; empty ones disabled with "Empty. Add a slide or instructions first."), then **New style…** as an action row. The list opens upward when there's no room below, as in the phone's bottom bar. The creator's first usable style is picked for them. With none, the picker reads "Pick a style" and Convert stays disabled until they pick None or make one.
- On desktop the hint under the picker reads "Glendy writes the draft in your "Cozy explainer" style." or, for None, "No style. Glendy picks a look that fits the video."
- **New style…** opens the full style editor (`StyleEditor` with `onUse`) in a dialog: name, inspiration carousels, inspiration images and instructions, all autosaved as on `/styles`. Its footer button stays disabled until the style exists, then **Use this style** waits for the saves and uploads to finish, closes the dialog and picks the style. Closing with × or Escape keeps the style in the library but leaves the pick as it was. A style that's still empty when used is refused with what to add.
- The pick only words the creator's message: "Turn this video into an Instagram carousel in my style, {title}." or, for None, "Turn this video into an Instagram carousel." (`carouselRequest` in `src/lib/carousel.ts`). `convertPost` takes that `message`, not a style id.

An earlier version opened a separate Pick a style sheet from the Convert button. The picker beside the button replaced it, so choosing a style is not an extra step.

Generation starts by itself when the conversion is ready, so the style has to be chosen at convert time. The message naming it is stored on the conversion (see "Handing off to generation").

## Reference slide upload

| | |
| --- | --- |
| Ways in | Drop on the drop zone or anywhere on the slides section, **choose files** (multi-select), or paste (⌘V / Ctrl+V) anywhere on the page outside the textarea |
| Types | JPEG, PNG, WebP. GIFs, HEIC and video are refused with a reason |
| Size | Up to 10 MB a file, stored as uploaded. The server does not scale images down |
| Count | 20 a style. The counter reads "6 of 20" and turns brand-blue at 20 |
| Order | Drag a tile to move it (long-press first on touch). There are no reorder buttons; a focused tile moves one place with the arrow keys. The first tile is the cover |
| Remove | ✕ on each tile: on hover or focus on desktop, always shown on touch. No confirmation; it is the creator's own screenshot and they still have it |
| Progress | Each file gets its tile right away at 50% opacity, with a progress bar. Uploads run three at a time |
| Failure | The tile shows "Upload failed" and **Retry**. Removing it cancels |

**Dragging files over the page** turns the drop zone blue and the mascot happy: "Ooh, let go!". Over a grid with slides already in it, the grid gets a blue ring and "Let go to add 3 slides".

![Dragging files over an empty style](styles/desktop-drag.png)

**Reordering** lifts the tile with a ring, a slight tilt and a shadow (`motion-safe:` only). The others slide apart.

![Reordering, desktop](styles/desktop-reorder.png)

## Validation and edge cases

![Errors, phone](styles/phone-errors.png)

| Case | Behavior and copy |
| --- | --- |
| Title empty | Allowed while editing. Saved as "Untitled style". Titles need not be unique |
| Title over 60 characters | The field stops at 60 |
| Instructions over 4,000 characters | The textarea stops at 4,000. A counter appears past 3,600. A paste that runs over is cut at 4,000 |
| Instructions only whitespace | Saved as empty |
| Wrong file type | Grouped in one alert under the grid, one line per file: "IMG_2210.HEIC: Glendy reads JPEG, PNG and WebP. Export it as a JPEG and drop it again." |
| File over 10 MB | "whole-deck.png is 14 MB. The limit is 10 MB a slide." |
| Image smaller than 320 px on its short side | Accepted with a note on the tile: "Tiny! Glendy may not see much in this one." |
| Dropping more than fit | The first files up to 20 are added in drop order. The rest are listed: "3 slides didn't fit. A style holds 20." |
| At 20 | The Add tile is gone, and drops are refused. "That's 20, a full mood board. Remove one to make room for another." |
| Upload fails | The tile shows **Retry**. A retry with the same image id never makes a second row |
| Leaving with uploads or unsaved instructions | The browser's leave-page prompt. Finished uploads and saved text are kept |
| More than 50 styles in a brand | **New style** is disabled with "50 styles is the most a brand can keep." `too_many_styles` |
| Two tabs editing one style | Title, instructions and slide order save separately, so edits to different parts both land. The same part is last write wins |
| Style deleted in another tab | The editor shows "This style was deleted." with a link back to Styles. Its pending saves return `not_found` |
| Empty style in the picker | Listed, disabled, with the reason |

![At the 20-slide limit](styles/desktop-limit.png)

## Copy

The brand comes from `siteConfig.name` ("Glendy"). The rest is sentence case, like the existing app. Whimsy goes in at most one place a screen: the empty state, the drag-over, the limit note.

| Where | Copy |
| --- | --- |
| Sidebar | Styles |
| Page subtitle | Styles Glendy follows when it writes your first draft. |
| Empty state | **What's your style?** Show Glendy the slides you wish you'd made and say what you love about them. Your first drafts start out looking like you. |
| Primary button | New style |
| Empty style card | Empty so far. Add a slide or some instructions. |
| Title placeholder | Name this style |
| Save state | Starts saving once you add something · Saving… · Saved · Couldn't save. Retrying… |
| Slides heading | Slides you love |
| Slides help | Screenshots of carousels or single slides. Drag to reorder; the first one is the cover. |
| Drop zone | **Drop slides you love** or choose files, or paste a screenshot. JPEG, PNG or WebP, up to 10 MB each, 20 in all. |
| Drag over | Ooh, let go! · Let go to add 3 slides |
| Instructions heading | Instructions |
| Instructions help | In your own words: tone, layout, type, color, do's and don'ts, anything Glendy should know. |
| Instructions placeholder | The example brief under "Instructions: one free-form field" |
| Picker label | Style |
| Picker without styles | Pick a style (Convert disabled until None or a new style is picked) |
| Picker hint | Glendy writes the draft in your "{title}" style. |
| Delete | Delete "{title}"? Its {n} reference slides and instructions go with it. Carousels you already made with this style keep their look. · Keep it · Delete style |

## Data model (D1)

Two tables (migration `drizzle/0012_carousel_style.sql`). Styles belong to the **brand**, like conversions and carousels, so every operation checks ownership by joining the brand on `owner_user_id`. Brand scope matches the rest of the app and keeps a manager's styles for each client separate. `created_by_user_id` still records who made it.

```
brand 1──* carousel_style 1──* carousel_style_image
```

The tables are named `carousel_style` and `carousel_style_image`, because a bare `style` reads like CSS in code and in queries. The UI and the operations say "style".

### `carousel_style`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | Generated by the client, so a double create is one row |
| `brand_id` | text fk `brand` cascade | Ownership |
| `created_by_user_id` | text fk `user` | |
| `title` | text | 1 to 60 characters after trimming (CHECK). "Untitled style" when created without one. Not unique |
| `instructions` | text | Free-form, up to 4,000 characters (CHECK). Empty string when none or only whitespace |
| `starter_slug` | text, null | The starter it was added from (`STARTER_STYLES` in `src/server/styles/starters.ts`). Unique per brand |
| `created_at`, `updated_at` | ms | `updated_at` moves on any change, including images, and orders the library |

- Index `(brand_id, updated_at)`. Unique index `(brand_id, starter_slug)`, so adding a starter twice is one row. At most 50 styles a brand, checked by `createStyle`.
- No status column. "Empty" (no instructions and no images) is computed, not stored.

### `carousel_style_image`

A reference slide. A row exists only once its bytes are in R2, like `post_asset`, so it has no status.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | Generated by the client before upload, so a retried upload is the same row |
| `style_id` | text fk `carousel_style` cascade | |
| `ordinal` | int | 0 is the cover. Dense: removing an image renumbers the rest 0..n-1 |
| `r2_key` | text unique | `brands/{brandId}/styles/{styleId}/{imageId}` |
| `file_name` | text | For the error list and support |
| `content_type` | text | `image/jpeg`, `image/png` or `image/webp` (CHECK) |
| `size_bytes` | int | 1 byte to 10 MB (CHECK) |
| `width`, `height` | int | Read from the image header on upload by `imageSize` in `src/lib/styles.ts` (JPEG, PNG, and WebP VP8, VP8L and VP8X) |
| `created_at` | ms | |

- Index `(style_id, ordinal)`. At most 20 rows a style: `addStyleImage` checks the count before the upload and again inside the insert, so parallel uploads can't pass it.
- An integer `ordinal` keeps the order easy to read. A style holds at most 20 images, so `reorderStyleImages` rewrites them all in one batch.
- The follow-up adds `note` (text, null) for "what I love about this one", which the model reads beside the image.

### `carousel_style_carousel`

A carousel made in Glendy and saved into a style: the third section of a style, beside the uploaded images and the linked TikTok and Instagram posts (`carousel_style_post`). It links the carousel, not a revision or an export: the style shows the carousel's newest `ready` export, so it follows each Download. Nothing is copied.

| Column | Type | Notes |
| --- | --- | --- |
| `style_id` | text fk `carousel_style` cascade | Part of the primary key |
| `carousel_id` | text fk `carousel` cascade | Part of the primary key, so a carousel is in a style once |
| `slide_ordinals` | text JSON, null | The picked slides, 0-based and sorted. Null is every slide. They apply by position to whichever export is shown; a pick past that export's slide count is skipped |
| `added_by_user_id` | text fk `user` | |
| `created_at` | ms | Orders the section, oldest first |

- Index `(carousel_id)`, for the cascade. At most 10 rows a style (`MAX_CAROUSELS`, counted apart from the linked posts), checked inside the insert like `addInspirationCarousel`, so concurrent saves can't pass it. Saving a carousel the style already holds updates its slides and is never refused.
- No status column. The shown export is the carousel's newest `ready` one, else its newest of any status (`shownExportId`). The state comes from it: `rendering` is `drawing`, `ready` is `ready`, and `failed` or no export is `failed`.
- The slides stream from `/api/exports/{exportId}/images/{ordinal}`, which checks ownership.

### R2 layout (`MEDIA` bucket)

```
brands/{brandId}/styles/{styleId}/{imageId}
```

Under the brand prefix, so deleting a style is one prefix delete.

A starter's slides are one shared copy in R2 at `starter-styles/{slug}/slide-NN.jpg`, put there by `npm run starters:r2` (`--remote` for production) and served to anyone at `/starter-styles/{slug}/slide-NN.jpg`. They are not in git. Their image rows hold `asset:/starter-styles/{slug}/slide-NN.jpg#{imageId}` (the suffix keeps `r2_key` unique), the image route redirects to the shared copy, and removing one never touches R2. The draft model reads the same copy. Every other image's bytes reach the browser only through `GET /api/styles/$styleId/images/$imageId`, which checks ownership through `styleImageKey` and answers with `cache-control: private`.

## Operations (headless)

Every operation lives in `src/server/styles/styles.ts`, takes `actor: { userId }` and a zod-parsed input, checks ownership, and returns `{ ok: true, … } | { ok: false, error }`. The error codes are `StyleError` in `src/lib/styles.ts`, which also holds their UI copy. Server functions in `src/server/styles/functions.ts` and the image route are thin adapters.

| Operation | Input | Result | Errors |
| --- | --- | --- | --- |
| `listStyles` | `brandId?` | `StyleListItem[]` (title, instructions start, `imageCount`, first 3 image ids, `isEmpty`, `starter`), most recently edited first, and `starters`: the starters the brand lacks (`slug`, `title`, `slideCount`, `covers`) | `not_found` |
| `restoreStarters` | `brandId?`, `slugs?` (all missing when omitted) | `styleIds` of the styles added; a starter the brand has is skipped | `not_found`, `too_many_styles` |
| `getStyle` | `styleId` | `StyleView` | `not_found` |
| `createStyle` | `brandId?`, `id` (client-made), `title?`, `instructions?` | `StyleView`, `created: boolean` | `not_found`, `too_many_styles`, `too_long` |
| `updateStyle` | `styleId`, `title?`, `instructions?` | `StyleView` | `not_found`, `too_long` |
| `deleteStyle` | `styleId` | `{ ok: true }` | none (idempotent) |
| `addStyleImage` | `styleId`, `imageId`, `fileName`, `contentType`, `bytes` | `StyleImageView`, `created: boolean` | `not_found`, `unsupported_type`, `too_large`, `too_many_images` |
| `removeStyleImage` | `styleId`, `imageId` | `{ ok: true }` | none (idempotent) |
| `reorderStyleImages` | `styleId`, `imageIds` (every image id of the style, in the new order) | `StyleImageView[]` | `not_found`, `invalid_order` |
| `styleImageKey` | `styleId`, `imageId` | The R2 key and content type | `not_found` |
| `saveCarouselToStyles` (`made-carousels.ts`) | `carouselId`, `slides?` (0-based; all when omitted), `add`: `{ kind: 'new', styleId, title }` or `{ kind: 'existing', styleId }` each, `remove`: style ids | `results`: per style `{ styleId, title, outcome: 'saved', carousel: MadeCarouselView }`, `{ …, outcome: 'removed' }` or `{ …, error }` | `not_found`, `not_draft`, `bad_slides` for the call; per style `not_found`, `too_many_styles`, `too_long`, `too_many_carousels` |
| `carouselStyleLinks` | `carouselId` | `links`: `{ styleId, addedAt, slideOrdinals }` of the brand's styles that hold the carousel | `not_found`, `not_draft` |
| `removeMadeCarousel` | `styleId`, `carouselId` | `{ ok: true }` | none (idempotent) |
| `editStyle` (`edit.ts`) | `styleId`, `title?`, `instructions?`, `addUploadIds`, `removeImageIds`, `imageOrder?`, `addInspirationUrls`, `removeInspirationPostIds`, `retryInspirationPostIds`, `addCarousels` (`{ carouselId, slides? }`, slides 1-based as `get_carousel` numbers them), `removeCarouselIds` | `StyleView` and `failed`: `{ field, id, error }` for each step that did not apply | `not_found`, `too_long` for the call |

- **Idempotent creates.** `createStyle` and `addStyleImage` take client-made ids, so a double submit or a retried upload returns the existing row with `created: false`.
- **Partial updates.** `updateStyle` writes only the fields it is given, so a title save never overwrites instructions typed in another tab.
- **Uploads** go through `POST /api/styles/$styleId/images/$imageId` with the file as the body and `content-type` and `x-file-name` headers. The route refuses a `content-length` over 10 MB before reading the body. `addStyleImage` checks the type, size and header, puts the bytes in R2, then inserts the row at the end. Error codes map to 4xx JSON `{ error }`.
- **Deleting** removes the R2 prefix and then the row (images cascade).

- **Saving a carousel** (`saveCarouselToStyles`) checks the carousel with `ownedDraft`, then handles each target on its own: `new` makes the style with `createStyle` (a client-made id, so a double submit is one style), `existing` must belong to the carousel's brand, and the link is upserted. One full style reports `too_many_carousels` and the others still save. Names in `remove` are unlinked, idempotently. When something was saved and the carousel has no export that is `ready` or `rendering` (none, or only failed ones), it starts one with `exportCarousel` at the latest revision. Otherwise it starts nothing: new exports come from Download. It returns at once, without waiting for the render. Saving again replaces the slides.
- **Try again** on a failed card calls `exportCarousel`, not a re-save, so the slides picked for the style stay.
- `carouselStyleLinks` is the read behind the Share list: when the carousel was added to each style and its slides, so Save can stay disabled when nothing would change.
- `madeCarousels(styleId)` (in `made-carousel-view.ts`, so `styles.ts` doesn't import the export code) returns `MadeCarouselView[]`: `{ carouselId, conversionId, title, exportId, state, slides: { ordinal, url }[], addedAt }`. The slides are listed only when `ready`.

- **MCP** (`src/server/mcp/tools.ts`): `create_style` (`createStyle`, `batchId` as its id), `create_starter_styles` (`restoreStarters`), `update_style` (`editStyle`) and `delete_style` (`deleteStyle`). `editStyle` runs the operations above in turn: the title and instructions first (a `too_long` stops the call before anything else changes), then removals, then adds, then `imageOrder`. An added upload is copied into the style through `addStyleImage` with an id hashed from the style and upload, so adding it again is one image.

`StyleView` is `{ id, brandId, title, instructions, starter, images: { id, width, height, ordinal }[], inspirationCarousels, madeCarousels, isEmpty, createdAt, updatedAt }`. `StyleListItem` counts the made carousels in `carouselCount`, lists their ids in `madeCarouselIds`, and its fan can show the first picked slide of a ready one (`{ kind: 'made', id: exportId, ordinal }`).

## Handing off to generation

Built. No style is linked to a conversion or a carousel. The creator's message names it, and Glendy fetches it with tools ([carousel editor](carousel-editor.md#how-the-draft-is-written)):

- `video_conversion.message` is the message composed at convert time, or null for the default request. `convertPost` takes `message` and sets it on insert and on the retry of a failed conversion that sends one. A conversion already in progress or ready keeps its message.
- `generateCarousel` takes `message` too, and it defaults to the conversion's, so the first draft and every later **Make slides** ask the same thing. Message 0 of the draft's conversation is that text, and a retry keeps it.
- Glendy calls `list_styles`, picks the style whose title the message names, and calls `get_style`. `styleSnapshot(brandId, styleId)` in `styles.ts` reads the title, the instructions and the R2 keys of the references for the run's brand only. The references are the style's uploaded images by ordinal, then the picked slides of its ready carousels made in Glendy (their export JPEGs), then every image slide of its ready inspiration carousels, each in link order, at most 20, stored in the tool result as keys, not copies.
- A style renamed or deleted after convert time is not found by its old name, and Glendy goes on with a clean look. The R2 prefix of a deleted style goes with it, so a reference that is gone mid-run goes out as a line of text. No image model sees the references: slide photos are video frames, and Remove captions edits one photo with nothing else changed.

Shortcuts, named in `analysis.ts` and `styles.ts`:

- A reference over 3.5 MB is skipped, because Anthropic caps an image at 5 MB of base64. References stop when the total passes 15 MB, to stay under the request limit. Nothing is resized, so a style of large screenshots can lose its later references. Resize on upload or at draft time if that happens.
- Skipped and missing references are not reported to the creator.
- Two styles read in one run can pass 15 MB together; nothing caps the run's total yet.

## Verification plan for the build

- Unit tests: `imageSize` for each format and for garbage (`src/lib/styles.test.ts`); the table CHECKs and the cascade from the brand (`src/server/db/schema.test.ts`); the operations' ownership, idempotency, limits, reorder validation and renumbering (`src/server/styles/styles.test.ts`); and the editor's working copy (`src/lib/style-session.test.ts`).
- `node scripts/verify-styles.ts` signs up a new user and runs every flow in Chrome at 1280px and 390px, checking D1 and local R2 after each step. `VERIFY_MEDIA=<dir>` keeps its videos and screenshots.

## Delivery

1. This document and the prototype. Done; the prototype is replaced by the real pages.
2. Tables, operations and the image route, with tests. Done.
3. The sidebar entry, list, create and edit pages. Done.
4. The picker on `/carousels/new`, then the generation hand-off.

## Open questions for Thomas

1. **Brand or user.** Styles belong to the brand here. Should a creator's styles follow them across brands instead?
2. **Sidebar.** Styles gets its own entry. Should Video to carousel join the sidebar in the same PR, and be renamed "Carousels" so phones don't wrap?
3. **Limits.** 20 slides a style, 10 MB a slide, 4,000 characters of instructions, 50 styles a brand. Any you want different? 20 images in one prompt costs real tokens; the follow-up may send only the first 8.
4. **Notes on slides.** A short "what I love here" note per reference slide would help the model a lot. Add it now or in the follow-up?
5. **Brand voice.** Resolved: the brand is "Glendy", from `siteConfig.name`, with sentence-case UI.
6. **Mascot poses.** The design uses the existing `idle`, `happy` and `error` moods. A new pose for the empty state would be a new brand asset, if you want one.
