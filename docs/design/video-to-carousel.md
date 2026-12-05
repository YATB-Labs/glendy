# Video to carousel

> **Boards replaced conversions** ([carousel boards](carousel-boards.md), PR 3). A conversion is now a board with one post as its source: `board`, `board_source` and `photo` replace `video_conversion` and `carousel_photo`, and the `CONVERT` Workflow is gone. The `CAROUSEL` Workflow has its board's post processed and waits for it before it drafts. Every Convert makes a new board, and a post already processed is not processed again. Routes are `/carousels/$boardId` and `/carousels/$boardId/$carouselId`. Where this document says conversion, read board and its source.

> **The board's chat replaced conversations** ([carousel boards](carousel-boards.md), PR 4). A board has one chat, `chat_message`, and each creator message starts a `glendy_turn`. The `TURN` Workflow processes the board's sources first, shown in the chat as `process_source` steps the model never sees, then starts the `CAROUSEL` Workflow on the turn's carousel, which drafts it into the same chat. A failed source fails the turn; Try again is the turn's next attempt (`retryTurn`). Convert lands on the board page, which shows the chat and the board's carousels as cards, not in the new carousel's editor. Where this document says a carousel's conversation, read its turn in the board's chat.

A creator picks a video they already posted on TikTok, Instagram or a Facebook Page, and Glendy turns it into a carousel. Phase 1 gets the video ready: Glendy downloads the whole post, transcribes it, and draws storyboard sheets at one frame per second. Phase 2 writes a first draft of slides, each on a photo cut from the video, and opens an editor that the creator, a future MCP client and Glendy's own agent all drive through the same operations. [Carousel editor](carousel-editor.md) is Phase 2's design. This document covers Phase 1 and points there.

Mockups: [Glendy video to carousel](https://claude.ai/artifact/C9e11x4kibuXHQAM89r7qZ) (8 screens, desktop and 390px phone). Inspiration came from Manychat's automation list and post picker. The layout is Glendy's own: a single picker page instead of a modal, soft pills and panels, and the mascot in empty and busy states.

## Scope

| | Phase 1 | Phase 2 ([carousel editor](carousel-editor.md)) |
| --- | --- | --- |
| Sidebar | "Carousels" entry, `/carousels` | Same |
| List | Every conversion with status | Adds carousel drafts per conversion |
| Picker | Posts from connected accounts, phone preview, Convert | Same |
| Pipeline | Scrape, download to R2, transcribe, storyboard | One model call writes the draft, ffmpeg cuts each slide's photo |
| Result page | Video, transcript, storyboard sheets | Carousel editor |
| Editing | None | Typed edit operations shared by the UI and, later, MCP and an agent |

## UX, screen by screen

Routes are files under `src/routes/_app/`. `NAV` in `src/routes/_app.tsx` has `{ label: 'Carousels', to: '/carousels' }`, after Analytics.

### 1. List (`/carousels`)

```
┌ sidebar ┐  Video to carousel                          (+ Convert a video)
│         │  Turn a video you already posted into a carousel.
│ Video to│  ┌──────────────────────────────────────────────────────────┐
│ carousel│  │ ▮  [Converting] Spent a week in the Bay…   Started 1 min │
│         │  │ ▮  TikTok · @dana.cooks · posted Nov 10                  │
│         │  │ ▮  Listening for what you said…                          │
│         │  └──────────────────────────────────────────────────────────┘
│         │  ┌ [Ready] My AI control center… · IG Reel · 0:48 · 3 sheets┐
│         │  ┌ [Couldn't convert] This is my current AI setup · Try again┐
```

- One `CARD` row per conversion, newest first: 9:16 cover, status pill, caption as title, platform and handle, a detail line, and a relative time. The whole row links to the conversion.
- Status pills: Converting (`brand-50` on `brand-700`), Ready (green), Couldn't convert (red). The detail line names the current stage while converting, the duration and sheet count when ready, and the error copy when failed.
- The page polls `listConversions` every 5 seconds only while a row is converting.
- **Empty state:** the mascot, "Your best videos, now swipeable", one sentence on what happens, and **Convert a video**.

### 2. Pick a video (`/carousels/new`)

```
← Video to carousel
Pick a video                                         ┌────────────┐
Videos from your connected accounts.                 │  phone     │
[All accounts] [@dana.cooks · TikTok] [@dana.kim]    │  preview   │
┌──┐ ┌──┐ ┌──┐ ┌──┐                                   │  cover,    │
│▶ │ │▶ │ │▦ │ │▶ │   ← selected card has a ring      │  caption,  │
└──┘ └──┘ └──┘ └──┘     carousel/photo cards dimmed   │  stats     │
 caption   date · 0:48                                └────────────┘
            (Show older videos)                      (Convert to carousel)
```

- One page, not a modal: a grid of the brand's posts on the left and a phone-frame preview on the right. Selecting is one click, converting is a second. The selection lives in the URL (`?post=<id>`), so a reload or a shared link keeps it.
- Account chips filter the grid. Posts come from `listConvertiblePosts`, 24 at a time, newest first, with a "Show older videos" button.
- Each card shows the cover from the existing `/api/posts/$postId/cover` route, a kind pill (Video, Reel, Carousel, Photo), the caption, the date and the duration.
- A post already converted shows a "Converted" pill, and the preview button reads **Open conversion** instead of **Convert to carousel**.
- **Disabled posts stay selectable**, so the creator learns why. Selecting a carousel or photo disables the button and shows a plain reason under the preview (on phones, in the bottom sheet), linked with `aria-describedby`:

  | Reason | Copy |
  | --- | --- |
  | `already_carousel` | This post is already a carousel, so there's nothing to convert. Pick a video instead. |
  | `photo` | This is a photo. Glendy converts videos. |
  | `no_video` | This post has no video. |
  | `too_long` | This video is longer than 30 minutes. Glendy handles up to 30 for now. |

- **Phones (390px):** a 3-column grid. The preview collapses into a sticky bottom sheet with the selected post, the reason line and the Convert button.
- **Empty states:** no connected accounts links to Manage accounts on `/analytics`. Accounts still importing say "Glendy is still importing your posts" and poll. No videos at all says so and links to Publish.

### 3. Converting (the first carousel's editor)

- Convert saves the conversion and its first carousel together, and opens that carousel's editor at `/carousels/$conversionId/$carouselId`. There is no separate prep screen: the editor's loading screen shows the whole job, video prep included (`carousel-editor.md`, "States and failures").
- While the video is prepped, Glendy's panel holds the creator's request, the center shows the video's cover under a scan line once the cover is downloaded (a plain placeholder before), and the header chip and the line under the cover name the prep step: Grabbing the video and its cover, Listening for what you said, Watching it second by second. Once the video is ready the same screen goes on to the draft. The page polls `getDraftLive` every 800 ms.
- `/carousels/$conversionId` redirects to the conversion's newest carousel whenever it has one and has not failed. With no carousel to open (a Convert that crashed before saving it) it falls back to a checklist page: the cover, the title, the steps, the current one bold with `aria-current="step"`, the mascot bobbing (`motion-safe:` only), and "You can leave this page. Glendy keeps going."

### 4. Ready

- The editor opens on the draft once it exists. The editor shows the video through **Original post**, and its frame timeline draws the storyboard.
- A prepped video with no carousel (its last one was deleted) shows a small card: "Your video is prepped", **Make slides** and **Delete**. **Delete** removes the conversion after an inline confirmation.
- No confetti. A first conversion is not yet a carousel, so it is not the milestone.

### 5. Couldn't convert

- An alert states what went wrong and what to do, then **Try again** and **Pick another video**. Personality comes last and small: "Even beans have off days."
- Copy per error code is in "Errors" below. Try again calls `convertPost` again, which retries the failed conversion.
- The same card shows on `/carousels/$conversionId` and in the editor of the carousel waiting on the video, in place of Glendy at work. A retry keeps that carousel, and Glendy writes it once the video is ready.

## Architecture

```
UI (server fns) ─┐
MCP tool ────────┼─► operations (src/server/carousel/conversions.ts) ─► D1
agent ───────────┘           │
                             └─► CONVERT Workflow ─► processPost ─► PROCESS Workflow (once per post)
                                        │                                ├─► Apify / Graph ─► R2 (posts/{id}/source/)
                                        │                                ├─► ffmpeg container ─► audio ─► Workers AI Whisper ─► D1
                                        │                                ├─► ffmpeg container ─► storyboard sheets ─► R2 + D1
                                        │                                └─► post.process_status in D1
                                        └─► waits on post.process_status, checks it's a video, starts the first carousel
```

- `src/lib/carousel.ts`: the shared vocabulary (statuses, error codes, block reasons) the UI imports.
- `src/server/posts/`: `process.ts` (`processPost` and the post's row writes), `workflow.ts` (`PostWorkflow`).
- `src/server/carousel/`: `conversions.ts` (operations), `workflow.ts` (`ConversionWorkflow`), `scrape.ts` (per-platform source fetchers), `apify.ts` (the Apify client), `media.ts` (ffmpeg container calls and Whisper), `processor.ts` (the container's Durable Object), `functions.ts` (server functions), plus `/api/conversions/$conversionId/assets/$assetId` for bytes.
- Nothing in `publish/` or `onboarding` changes.

## Data model (D1)

Two levels, because the work has two owners:

- **What a post is** belongs to the platform post, on the hub, like `post` and its cover. Downloaded media, the transcript and the storyboard depend only on the post's bytes. They are the same for every brand and every retry, so they hang off `post` and are computed once.
- **What a brand asked for** belongs to the brand: the conversion (and in Phase 2 its carousels). It is a spoke of the post: it carries its own outcome and ownership, and reads progress from the post.

Processing is on the post too: `process_status` (`queued → scraping → downloading → transcribing → storyboarding → ready`, or `failed`; null until something asks), `process_attempt`, `process_error_code` (a `PostError`), `process_error_detail`, `scrape_run_id`, `scrape_cost_usd` and `processed_at`. A carousel or image post stops after `downloading`: one `image` asset per slide. Every spoke (a conversion, an inspiration carousel on a style) calls `processPost(postId)`, which starts the run or joins it, and gives a failed post a new attempt.

```
post (hub, existing) 1──* post_asset 1──? video_transcript
                                     1──* storyboard_sheet
brand 1──* video_conversion *──1 post
           video_conversion 1──* carousel 1──* carousel_revision      (Phase 2)
```

### `post_asset` (hub)

One file Glendy downloaded from a post. A row exists only once its bytes are in R2, so it has no status.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `post_id` | text fk `post` cascade | |
| `role` | text fk `asset_role` | `video`, `image`, `audio` (Instagram's separate music track), `cover` |
| `ordinal` | int | Position in the post: 0 for a single video, the slide index in a carousel |
| `r2_key` | text unique | See "R2 layout" |
| `content_type`, `size_bytes` | text, int | From the download response |
| `width`, `height`, `duration_ms` | int null | From the scrape (TikTok `videoMeta`, Instagram `videoDuration`, Graph `length`) |
| `source` | text | `apify` or `graph`, for support |
| `created_at` | ms | |

Unique `(post_id, role, ordinal)`. A carousel `[photo, video, photo]` is `(image,0) (video,1) (image,2)`. Glendy downloads carousels and photos too (the spec wants both), even though only videos convert today.

### `video_transcript` (hub)

| Column | Type | Notes |
| --- | --- | --- |
| `asset_id` | text pk fk `post_asset` cascade | The video it transcribes |
| `model` | text | `@cf/openai/whisper-large-v3-turbo` |
| `language` | text null | As detected |
| `has_speech` | bool | False when Whisper found no words. Not an error |
| `text` | text | The full transcript |
| `srt` | text | The whole video as one SubRip file, cues numbered 1…n across it, long segments split at about 7 s. Empty when silent |
| `segments` | json | `[{ startMs, endMs, text, words?: [{ startMs, endMs, word }] }]`, zod-checked on read |
| `created_at` | ms | |

Segments live in one JSON column, not a segment table. Every reader loads the whole transcript, nothing queries a single segment, and a 10-minute video is under 100 KB with word timings, far below D1's 2 MB row limit. A segment table would add a join and a batch insert for no query it enables.

### `storyboard_sheet` (hub)

| Column | Type | Notes |
| --- | --- | --- |
| `asset_id` | text fk `post_asset` cascade | |
| `sheet` | int | 0, 1, 2, … |
| `r2_key` | text | |
| `start_ms` | int | `sheet × 16 000` |
| `interval_ms` | int | 1000 |
| `columns`, `rows` | int | 4, 4 |
| `frame_count` | int | 16, fewer on the last sheet |
| `tile_width`, `tile_height` | int | Pixels per cell |

Primary key `(asset_id, sheet)`. Frames get no rows: frame `i` of a sheet is at `start_ms + i × interval_ms`, in cell `(i mod columns, ⌊i / columns⌋)`. A model gets that mapping in its prompt and can name any second of the video.

### `video_conversion` (brand)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `brand_id` | text fk `brand` cascade | Ownership: every read and write checks `brand.owner_user_id` |
| `post_id` | text fk `post` cascade | |
| `created_by_user_id` | text fk `user` | |
| `status` | text fk `conversion_status` | `queued`, `ready` or `failed`. See the state machine |
| `attempt` | int | Starts at 1. The Workflow instance id is `${id}-${attempt}` |
| `error_code` | text null | A `ConversionError`: the post's `PostError`, or `not_a_video` |
| `error_detail` | text null | Provider message for support. Never shown as copy |
| `message` | text null | The creator's message for the first draft, such as "Turn this video into an Instagram carousel in my style, Cozy.". Null is the default request. See [Carousel Styles](styles.md#handing-off-to-generation) |
| `created_at`, `updated_at`, `finished_at` | ms | |

Unique `(brand_id, post_id)`. Index `(brand_id, created_at)`.

### State machine

```
queued ─(post ready and a video)─► ready
   └──(post failed, or not a video)─► failed ─(convertPost)─► queued (attempt + 1)
```

- Stored, a conversion is `queued`, `ready` or `failed`. While it is `queued`, `ConversionView.status` shows the post's stage: `scraping` and `downloading` as `downloading`, then `transcribing` and `storyboarding` (a ready post whose conversion hasn't caught up shows `storyboarding`). Clients see the same statuses as before the post hub.
- Only the Workflow ends a conversion, and only a queued one, with `WHERE status = 'queued' AND attempt = ?`. A stale instance from an older attempt can't overwrite a newer one. The post's run is guarded the same way by `process_attempt`.
- Retry is one conditional `UPDATE ... SET status = 'queued', attempt = attempt + 1, error_code = NULL WHERE id = ? AND status = 'failed'`. Two concurrent retries produce one new attempt.

Enumerations (`asset_role`, `post_process_status`, `conversion_status`) are lookup tables, per the README's rule that adding a value must be an `INSERT`, never a table rebuild. Error codes are free text typed in TypeScript, like `publish_job.error_code`.

### Idempotency and dedupe

- **Converting the same post twice** returns the brand's existing conversion: in progress, ready, or retried if it failed. The unique `(brand_id, post_id)` makes a double submit insert one row; the loser reads the winner's. Only the call that inserted the conversion saves its first carousel (`generating`, with its draft conversation opened on the request), so a double submit makes one carousel too, and every call returns the first carousel's id. A retry keeps that carousel. If a crash leaves a conversion with no carousel, the `carousel` step makes one.
- **Processing once:** a post is processed once for everyone. `processPost` leaves a ready post alone, and each stage of a run first checks for its output (`post_asset` video row, `video_transcript` row, all `storyboard_sheet` rows) and skips if present. A second brand converting the post, a style linking it, or a retry after a storyboard failure reuses everything already done. A carousel is scraped again on a retry; slides already downloaded are kept.
- **Converging writes:** R2 keys are deterministic and rows are upserts on their unique keys. Two Workflows racing on the same post write the same bytes to the same keys and end in the same state.
- **Starting the Workflows:** the instance ids are `${conversionId}-${attempt}` and `${postId}-${process_attempt}`, so a retried `convertPost` call finds the running instance ("already exists") instead of starting a second one, as `createPublishJob` does.

### Phase 2 tables

`carousel`, `carousel_revision`, `carousel_photo`, `photo_edit` and the export tables are in [Carousel editor](carousel-editor.md#data-model). A conversion has many carousels, so another version is a new carousel from the same prepared video, never a new download.

### Deletion

- `deleteConversion` deletes the conversion row (and in Phase 2 its carousels, by cascade) and their brand-scoped R2 prefix. It is idempotent: deleting a missing conversion returns `ok`.
- The post's files, transcript and storyboard stay: the post owns them, and the next spoke that uses it needs no new scrape.
- A brand deleted from D1 cascades its conversions. Hub media stays with its post; a purge, when it comes, takes the `posts/{id}/` prefix.

## R2 layout (`MEDIA` bucket)

```
accounts/{accountId}/posts/{postId}/cover                                   existing
posts/{postId}/source/{ordinal}-{role}.{ext}                               post_asset
posts/{postId}/derived/{assetId}/storyboard/{sheet}.jpg                     storyboard_sheet
brands/{brandId}/conversions/{conversionId}/photos/{photoId}.jpg            Phase 2 slide photos
brands/{brandId}/carousels/{carouselId}/exports/…                           Phase 2 exports
```

- Hub data sits under the post, which may have no account, so purging a post is one prefix delete.
- Brand data sits under the brand prefix, so deleting a brand or carousel is one prefix delete.
- Extracted audio is never stored. It goes from the container straight to Whisper inside one step.
- Bytes reach the browser only through `/api/conversions/$conversionId/assets/$assetId`, which checks ownership through an operation, the way the cover route does.

## Workflows

### `CONVERT`, `ConversionWorkflow`

| Step | Does |
| --- | --- |
| `load` | Reads the conversion. Stops if the attempt is stale or final |
| `process` | `processPost(postId)`: starts or joins the post's run |
| `post:{n}` + `step.sleep('10 seconds')` | Reads the post's progress until it is `ready` or `failed`; up to 360 polls (an hour) |
| `find-video` | A ready post must be a video with a video asset, else `not_a_video` |
| `ready` / `finished` | Final status, `finished_at`; a failed post's code and detail are copied |
| `carousel` | Starts writing the first carousel that `convertPost` saved, or makes one when none is left |

### `PROCESS`, `PostWorkflow`

Same shape as `PublishWorkflow`: one step per external call, status saved on the post between stages, known failures returned as data, a `finished` step that records the error.

| Step | Does | Retries |
| --- | --- | --- |
| `load` | Reads the post and, when it has one, its account. Stops if the attempt is stale or final | none |
| `find-video` | A video already downloaded skips the scrape | |
| `status:scraping` | Moves the post | |
| `scrape:start` | Facebook: Graph `/{video-id}?fields=source,length` answers at once. Instagram with a connected author: Instagram's own API first. Otherwise starts an Apify run on the permalink, saves `scrape_run_id` | 3, exponential |
| `scrape:poll:{n}` + `step.sleep('10 seconds')` | `GET /v2/actor-runs/{id}` until `SUCCEEDED`; up to 12 polls | Apify 502/503/504 HTML is transient |
| `scrape:result` | Pages the dataset, parses the item with zod into `ScrapedPost`, saves `scrape_cost_usd` | 3 |
| `scrape:{round}:kind` | Saves `media_type` from what was scraped | |
| `download:{role}:{ordinal}` | Streams each URL into R2 at once (signed CDN URLs expire), upserts `post_asset`. A video or slide that gets a 403, 404 or 410, or runs out of retries, gets a fresh scrape of that one post: up to 3, after waits of 30, 60 and 120 s, then `download_failed`. A carousel or image is `ready` here | 3 |
| `probe` | ffprobe in the container: the exact length (saved on the asset) and whether there is sound. Over 30 minutes ends `too_long` | 3 |
| `status:transcribing` | | |
| `transcribe:{chunk}` | The container cuts 60 s of mono 16 kHz audio at `60 × chunk` s, then Whisper transcribes it; timestamps shifted by the chunk start. A video without sound skips this | 3 |
| `transcript` | Once every chunk is done, writes the video's one `video_transcript` row: the text, an `srt` file numbered across the whole video, and the segments | |
| `status:storyboarding` | | |
| `storyboard:{sheet}` | The container draws the sheet from `16 × sheet` s in one ffmpeg pass; the Workflow stores the JPEG in R2 and inserts the sheet row | 3 |
| `ready` / `finished` | Final status, `processed_at`, error code | |

Workflows keep each step's return value, so a resumed instance never repeats a finished download or transcription. Step outputs are ids and keys only, well under the 1 MiB step limit.

### `ScrapedPost`, the adapter boundary

```ts
type ScrapedPost = {
  kind: 'video' | 'carousel' | 'image'
  durationMs: number | null
  items: { role: AssetRole; ordinal: number; url: string; contentType: string | null }[]
  costUsd: number | null
}
```

Each source turns its own output into this one shape. The Workflow and the tables never see Apify or Graph fields.

| Platform | Source | Fields used |
| --- | --- | --- |
| TikTok | Apify actor `OtzYfK1ndEGdwWFKQ` with `postURLs: [permalink]`, `resultsPerPage: 1`, `shouldDownloadVideos`, `shouldDownloadCovers`, `shouldDownloadSlideshowImages: true`. Fallback actor `clockworks/tiktok-video-scraper` | `mediaUrls[0] ?? videoUrl`, `isSlideshow`, `slideshowImageLinks[].downloadLink ?? tiktokLink`, `videoMeta.coverUrl`, `videoMeta.duration` |
| Instagram | First Instagram's own API with the account's token (`/{media-id}?fields=media_type,media_url,thumbnail_url,children{…}`), free. Meta leaves out `media_url` for Reels with copyrighted music; then, or when the call fails, Apify actor `shu8hvrXbJbY3Eb9W` with `directUrls: [permalink]`, `resultsLimit: 1` | API: `media_url`, `thumbnail_url`, `children[].media_url`. Apify: `videoUrl`, `images[]`, `childPosts[]` (`type`, `videoUrl ?? displayUrl`), `displayUrl`, `audioUrl`, `videoDuration` |
| Facebook Page | Graph API with the Page token (no Apify) | the attachment's video id, then `source`, `length`, `picture` |

`APIFY_API_TOKEN` is a Worker secret from Infisical. `APIFY_API_ORIGIN` is a var, overridden in `.dev.vars` to `scripts/fake-apify.ts`, like the fake TikTok and Meta servers. Runs use start-then-poll, never `run-sync` or webhooks, so a Workflow step never waits on a long HTTP call.

## Media processing: what runs where

All video work runs in **ffmpeg on Cloudflare Containers**. Thomas chose this over the Media Transformations and Images bindings, which Phase 1 first shipped with, to lift their 10-minute and 100 MB limits. The design follows Yorby's media-processing-server.

- `containers/media/`: a Dockerfile (Node 22 slim with ffmpeg and DejaVu fonts) and `server.mjs`, a dependency-free HTTP server with three routes:
  - `POST /probe`: length, size and whether the video has sound, from ffprobe.
  - `POST /audio`: a slice of mono 16 kHz M4A for Whisper.
  - `POST /storyboard`: one 4×4 sheet in a single ffmpeg pass, `fps=1,scale,drawtext,tile=4x4`. Each frame has its time burned in, and cells past the end stay black.
- `src/server/carousel/processor.ts`: `MediaProcessor`, the Durable Object that runs the container (`standard-1`: ½ vCPU, 4 GiB, 8 GB disk; up to 10 instances). There is one instance per source video, so the video downloads into the container once and its audio chunks and sheets reuse it.
- **R2 access without credentials.** The container has no internet. Its only outbound route is `http://r2.internal/<key>`, which the Worker answers from the `MEDIA` binding, read-only and only for `posts/*/source/*` keys. Results come back in the HTTP response, and the Workflow writes them to R2 and D1.
- **Limits:** 30 minutes and 1 GB per video (`MAX_VIDEO_MINUTES`, `MAX_VIDEO_GB` in `src/lib/carousel.ts`). That is 30 transcription chunks and 113 sheets at most.
- **Local dev** builds the image with Docker. On Apple Silicon it builds for `linux/amd64` under emulation, so the first `vite dev` takes several minutes; later runs reuse the cached layers. Whisper still runs on Workers AI through the `AI` binding (`remote: true`).

## Operations (headless)

Every operation takes `actor: { userId }`, parses a zod input, checks ownership through `requireBrand` or `brand.owner_user_id`, and returns `{ ok: true, … } | { ok: false, error }`.

| Operation | Input | Result | Errors |
| --- | --- | --- | --- |
| `listConvertiblePosts` | `brandId?`, `accountId?`, `before?` (cursor), `limit` (≤ 48) | Posts with `kind`, `durationMs`, `hasCover`, `blocked: BlockReason \| null`, `conversionId \| null`, and `next` | `not_found` |
| `listConversions` | `brandId?`, `status?`, `before?`, `limit` | `ConversionView[]` newest first, and `next` | `not_found` |
| `getConversion` | `conversionId` | `ConversionView`, plus `assets`, `transcript`, `sheets` once ready | `not_found` |
| `convertPost` | `brandId`, `postId`, `message?` | `ConversionView`, `created: boolean`, `carouselId: string \| null` (the first carousel) | `not_found`, `already_carousel`, `photo`, `no_video`, `too_long`, `no_access` |
| `deleteConversion` | `conversionId` | `{ ok: true }` | none (idempotent) |
| `getConversionAsset` | `conversionId`, `assetId` | The R2 object | `not_found` |

`ConversionView` is `{ id, status, attempt, errorCode, post: { id, platform, accountName, caption, kind, durationMs, hasCover, permalink }, createdAt, updatedAt, finishedAt }`. Clients poll `getConversion` and never read Workflow state directly.

`no_access` means the brand no longer has a live connection to the post's account. A disconnected account's posts are hidden from the brand, so they can't be converted.

### Errors (`ConversionError` in `src/lib/carousel.ts`)

| Code | Shown as |
| --- | --- |
| `post_unavailable` | The post looks private or deleted, so the download failed. Make it public, then try again. |
| `not_a_video` | This post turned out to be a slideshow, not a video. |
| `too_long` | This video is longer than 30 minutes. Glendy handles up to 30 for now. |
| `too_large` | This video file is over 1 GB. Glendy can't process it yet. |
| `scrape_failed` | Glendy couldn't reach the video. Try again in a few minutes. |
| `download_failed` | The download kept failing. Try again. |
| `transcribe_failed` | Glendy couldn't transcribe the audio. Try again. |
| `storyboard_failed` | Glendy couldn't read the video's frames. Try again. |
| `unknown` | Something went wrong on Glendy's side. Try again. |

## Phase 2

[Carousel editor](carousel-editor.md) designs Phase 2: the draft, the document and its operations, the editor, photos, Remove captions, export and the tables. It replaces the sketch this section used to hold.

## Verification plan

- Unit tests for the zod parsers of each Apify dataset item and Graph response (using recorded fixtures), the state-machine guards, and the `listConvertiblePosts` block reasons.
- `scripts/fake-apify.ts` serves the run, poll and dataset endpoints and a fixture MP4 with speech, so `npm run verify:flow` drives TikTok and Instagram conversions end to end against local D1 and R2. The ffmpeg container runs locally in Docker; Workers AI runs remotely even in dev, so that journey makes real, cheap Whisper calls.
- A live run with a real connected post through the `dev.glendy.ai` tunnel needs a person and the Apify token.
- Screenshots of every screen at 1280px and 390px in the UI PR.

## Delivery

One job per PR, stacked, none merged while reviewers use glendy.ai:

1. This document.
2. Tables, operations and the Workflow's scrape and download stages, with the fake Apify server.
3. Transcription and storyboards.
4. The sidebar entry, list, picker, progress and ready pages.

## Open questions for Thomas

1. **Apify token.** The Infisical CLI on the build machine had no login, so I couldn't check whether `APIFY_API_TOKEN` exists in Glendy `dev` and `prod`. Until it does, conversions run only against the fake Apify server.
2. **Instagram without Apify.** Decided: Instagram's own API first, Apify when Meta leaves out the file URL or the call fails. `post_asset.source` records which one served each file.
3. **Facebook Page video `source`.** The design reads it from Graph with the Page token. Meta may require `pages_read_user_content` for it, which the Pages configuration doesn't request today. Needs a live check.
4. **Length cap.** Decided: ffmpeg on Containers, with videos up to 30 minutes and 1 GB.
5. **Hub media retention.** Source media is deleted with the last conversion that uses it, and otherwise follows the post (connected-accounts open decision 1). Is that the policy you want?
6. **Re-converting.** Decided: one conversion per brand and post. Another take is a new carousel from the same prepared video.
7. **Cost tracking.** Apify cost is recorded per conversion. Workers AI and Containers costs aren't. Do you want per-brand quotas before launch?
8. **Phase 2 rendering and model.** Decided: Browser Run screenshots for export, and Claude Sonnet 5.5 through Cloudflare AI Gateway for the draft. See [Carousel editor](carousel-editor.md#decisions).
9. **Path and label.** `/carousels`, labelled "Video to carousel" in the sidebar. A shorter label, such as "Carousels", fits phones better.
