# Video to carousel

On `/carousels` a creator lists their conversions, picks a posted video on `/carousels/new`, and follows it on `/carousels/$conversionId` until it is ready or failed. Design: `docs/design/video-to-carousel.md`.

## Sub-features

- Operations in `src/server/carousel/conversions.ts` (`listConversions`, `listConvertiblePosts`, `getConversion`, `convertPost`, `deleteConversion`, `conversionAssetKey`); `functions.ts` holds the server functions the pages call. The `CONVERT` Workflow (`workflow.ts`) scrapes the post through Apify (TikTok, Instagram) or Graph (Facebook Pages) and downloads the video and cover into R2.
- Pages: `src/routes/_app/carousels.index.tsx` (list, polls every 5 s while a row converts), `carousels.new.tsx` (picker, `?account=` and `?post=`), `carousels.$conversionId.tsx` (converting checklist polled every 2 s, ready, failed). Copy for block reasons and error codes is in `src/components/carousel.tsx`.
- `GET /api/conversions/{id}/assets/{assetId}` streams a downloaded file to the owner with Range support (`src/lib/byte-range.ts`). Anyone else gets 404.

## How to get to it (user POV)

Finish onboarding, then choose Video to carousel in the sidebar.

## Driving it with verify:flow

Look for the `✓` lines under "Video to carousel (fake Apify server)". The harness starts `scripts/fake-apify.ts`, which scrapes every video to `scripts/fixtures/talking.mp4`. It checks the empty state, the account chips, that a `@dana.studio` carousel stays selectable with Convert disabled and the reason linked by `aria-describedby`, 24 posts per page and "Show older videos", that `?post=` survives a reload, the converting checklist, the ready page's `<video>` loading 17 s from the asset route, the D1 rows and R2 bytes, a `Range: bytes=0-99` answer of 206, a failure set in D1 and Try again (attempt 2), the "Converted" pill and Open conversion, 404 for another signed-in user and for no session, and Delete.

Before converting, the harness deletes the picked hub post's conversions and assets, since a run stopped midway leaves them and the Workflow would reuse the video instead of downloading it. `VERIFY_SHOTS` saves each state at 1280px and 390px.
