# Media library

A brand keeps the images it wants to reuse in its media library, uploaded once and found again by searching. It also keeps the videos and other files attached to slide and video comments (see "Videos and other files"). A click or a drag puts an image on a slide as a photo layer (see "On a slide").

## Uploads, in the editor

The carousel editor's rail has an **Uploads** tab, after Glendy, Text and Elements. Its panel shows:

- **Upload files.** Picks several images at once. Dropping files anywhere on the panel uploads them too. Each upload shows its own picture, faded and pulsing, until it is stored. A file that isn't an image is skipped, with a message.
- **Search your uploads.** Finds images by meaning, after a short pause in typing (see "Search"). An empty search shows the whole library. "Nothing matches" when no image is close enough.
- **The grid.** Two masonry columns of small copies, newest first, a page of 50 at a time with **Show more**. Under each picture are its name, cut to one line, and when it was uploaded ("45 minutes ago"). While Glendy is naming a new upload its caption says "Glendy's naming this…", and the panel checks back every 2.5 seconds until the new name arrives. A file still uploading shows its file name and "Uploading…".
- **The ⋯ menu.** Hovering a tile shows a ⋯ button, as in Canva. Its menu shows the name, which you edit in place to rename the image (Enter or clicking away saves, Escape undoes), and when it was uploaded. **Copy name** and **Copy ID** put the name or the upload's id (`as_…`, the `uploadId` the MCP tools take) on the clipboard, and the item reads Copied. **Download** saves the original file. **Delete…** asks once, then deletes the image for good (see "Delete"). There are no folders yet.

## On a slide

A click on a tile adds the image to the selected slide as a photo layer, and dragging a tile onto a slide adds it where it drops (`docs/design/carousel-editor.md`, "Photo layers"). Above the grid, "From your video" offers **Pick a moment**, a frame from the video as a photo layer. While a photo layer's Replace is set to From your uploads, the tiles say "Use" and a click swaps the layer's photo.

`usePhotoForCarousel(carouselId, assetId)` copies the upload into the carousel's video's photos (`carousel_photo`, origin `library`) once, so the carousel never depends on the library: deleting the upload later leaves the slide as it is.

## What Glendy does with an upload

`uploadBrandAsset` stores the file in R2 (`brands/{brandId}/library/{assetId}`) and the `brand_asset` row as `ready`, so the image is usable at once. It then queues a `brand_asset_analysis` row and starts the `ASSET_ANALYZE` Workflow (`AssetAnalyzeWorkflow`, instance `{assetId}-{attempt}`). A failed analysis leaves the asset as uploaded, named by its file. The steps:

1. **Small copy.** The Images binding scales the picture down to at most 1024 px on its longer side, as WebP, stored beside the original (`….small.webp`, `thumbnail_r2_key`). The grid shows it (`?size=small` on the file route), and the model sees only it, so a huge upload costs the same as a small one. The Images binding's `info` fills in the size when the upload didn't send one.
2. **Describe.** One call to `claude-haiku-5-5` through AI Gateway, with the small copy and the file name, forced to the `describe_image` tool. It returns a short `title`, `nameIsDescriptive`, a one or two sentence `description`, `tags`, `colors` and the `visibleText` in the picture. A model error that a retry won't fix fails the analysis (`describe_failed`) without retrying.
3. **Name.** When the model finds the file name says nothing (a camera, screenshot, download or random name), the asset is named after its `title` (`name_source = 'generated'`). `Screenshot 2026-12-07 at 9.30.41 PM.png` becomes "GitHub contributions 2024"; `fall-moodboard.png` keeps its name. A name the creator gave (`name_source = 'user'`) is never replaced. The original `file_name` never changes.
4. **Index.** The asset's name, description, tags, colors and visible text, one per line, are embedded with `@cf/baai/bge-m3` (Workers AI, 1024 dimensions) and upserted into the `glendy-brand-assets` Vectorize index under the asset's id, in the brand's namespace. The analysis is then `ready`.

`renameBrandAsset` names an asset as the creator chose and embeds it again, so the new name finds it.

## Videos and other files

A file attached to a slide comment, or to a review comment on a video, is an upload like any other, with `kind` `photo`, `video` or `file`. `carousel_comment_attachment` links it to the message, and `video_comment_attachment` to the review comment, so one file is stored once and can be on many comments. Deleting a comment keeps its files here. Deleting an upload takes it off its comments, and the confirmation says so.

`src/server/library/files.ts` takes them in 25 MB parts, up to R2's limit. `startUpload` (the browser) and `requestUploads` (an agent) make the row as `uploading`, and `finishUploads` joins the parts when the comment is sent. A file on a video comment is linked first and sent after: `finishUpload` joins its parts, and `resumeUpload` goes on with one that stopped. The library doesn't list a file until then, and the cron removes one that is never sent.

The same Workflow processes them:

- **Video.** A small copy of a frame a third of the way in, which the model describes, then a Whisper transcript (`brand_asset_transcript`) and storyboard sheets (`brand_asset_storyboard`). The steps are the ones a post's video goes through (`src/server/carousel/analysis.ts`). What is said is searchable. A video over 30 minutes has no transcript or storyboard, and one over 1 GB isn't read at all.
- **File.** Indexed by its name.

Only a photo goes on a slide, in the tray, on a cover or into image generation. Clicking a video or a file in the editor's panel opens it.

## The Uploads page

The sidebar's **Uploads** (`/uploads`) is the panel unfolded into a library, sharing its hook, tile and ⋯ menu (`src/components/uploads.tsx`).

- **Find.** Search, filter chips (All, In a carousel, Not used yet), a sort (newest or oldest first) and, with more than one brand, a brand picker. Dropping files anywhere on the page uploads them. Masonry from two columns on a phone to five on a wide screen.
- **Used in a carousel.** Derived when read, with no table: a carousel uses an upload when its document holds the id of a `carousel_photo` copied from it. Each view carries `carouselCount`, the detail lists the carousels, and `used` filters on it.
- **The tray.** A circle on each tile selects it, and the selected tiles show their number in the order picked. The tray at the bottom shows them in that order. **Make a carousel with N** calls `createScratchCarousel` with `uploadIds` and opens the board: one slide per upload, each a full-bleed photo layer (retries make it once). **Delete…** deletes them all after one confirm (`deleteBrandAssets`).
- **The detail sidebar.** A click opens the upload in a sidebar docked beside the grid (a bottom sheet on phones), so the grid stays usable: click another tile to switch, × or Escape to close. It shows the picture with its name (edit in place), size, dimensions, type, description, tags, the carousels that use it, Add to tray, Download and Delete.

Agents get the same through `list_uploads` (`sort`, `used`, a `brandId` or `carouselId`, paging), `get_photo`, `update_upload`, `delete_uploads` and `create_carousel` with `uploadIds`.

## Delete

`deleteBrandAssets` (and `deleteBrandAsset`, which calls it) deletes an asset for good: its vector in the index, the picture and its small copy in R2, then its `brand_asset` row and analysis. The vector and files go first, so a failure leaves the asset listed for another try. Vectorize applies the vector's deletion asynchronously, like an upsert; search never shows it meanwhile, since it loads results from D1. An analysis still running when its asset is deleted can write a small copy or vector afterwards; nothing reaches them.

## Search

`searchBrandAssets` embeds the query with the same model and asks Vectorize for the nearest assets in the brand's namespace. It keeps matches scoring at least 0.45, then loads them from D1, best first. The analysis is ready a few seconds after upload, but Vectorize spreads a new vector to its query replicas over several minutes, so until then a search can miss the asset some of the time. Nothing waits on that: the asset is usable at once and shows its name as soon as the analysis is ready.

## Data

| Table | Holds |
| --- | --- |
| `brand_asset` | The upload and its `kind` (`photo`, `video` or `file`, lookup `brand_asset_kind`), plus `name` (null shows the file name without its extension) and `name_source` (`generated` or `user`, lookup `asset_name_source`). |
| `brand_asset_analysis` | One row per asset: the Workflow's `status` (`queued`, `working`, `ready`, `failed`, lookup `asset_analysis_status`), `attempt` and `error_code`, what the model saw (`title`, `description`, `tags`, `colors`, `visible_text`, `name_was_descriptive`, `model`), and the index's `embedding_model` and `indexed_at`. |
| `brand_asset_transcript` | A video's transcript: `text`, `srt`, `segments`, `language`, `has_speech`, `model`. |
| `brand_asset_storyboard` | One row per storyboard sheet of a video: its R2 key, first moment, interval and grid. |
| `carousel_comment_attachment` | The uploads on a comment's message, in order. |
| `video_comment_attachment` | The uploads on a video's review comment or reply, in order. |

Migration 0043 adds the first two, and 0097 the other three. Assets uploaded before it have no analysis row and show their file name.

## Headless

| Operation | Web adapter | API |
| --- | --- | --- |
| `listBrandAssets` | `listBrandAssetsFn` | `GET /api/brands/{brandId}/assets` (`kind`, `sort`, `used`, `cursor`, `limit`) |
| `searchBrandAssets` | `searchBrandAssetsFn` | `GET /api/brands/{brandId}/assets?q=…` |
| `uploadBrandAsset` | — | `POST /api/brands/{brandId}/assets` (multipart `file`) |
| `renameBrandAsset` | `renameBrandAssetFn` | `PATCH /api/brands/{brandId}/assets/{assetId}` (`{ "name" }`) |
| `deleteBrandAsset` | `deleteBrandAssetFn` | `DELETE /api/brands/{brandId}/assets/{assetId}` |
| `deleteBrandAssets` | `deleteBrandAssetsFn` | — |
| `getBrandAsset` | `getBrandAssetFn` | — |
| `usePhotoForCarousel` | `pickUpload` | — |
| `serveUpload` | — | `GET /api/brands/{brandId}/assets/{assetId}/file[?size=small][?sheet=N][?download=1]` |
| `startUpload` | `startUploadFn` | — |
| `receiveUploadPart` | — | `PUT /api/uploads/{uploadId}/parts/{partNumber}` |
| `openUpload` | — | MCP `get_upload_file` |

Each view carries `name`, `analysis` (the status, or null) and `thumbnailUrl`, so a client can show progress and the new name.
