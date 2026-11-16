# Video to carousel

On `/carousels` a creator lists their conversions, picks a posted video on `/carousels/new`, and follows it on `/carousels/$conversionId` until it is ready or failed. Design: `docs/design/video-to-carousel.md`.

## Sub-features

- Operations in `src/server/carousel/conversions.ts` (`listConversions`, `listConvertiblePosts`, `getConversion`, `convertPost`, `deleteConversion`, `conversionAssetKey`); `functions.ts` holds the server functions the pages call. The `CONVERT` Workflow (`workflow.ts`) scrapes the post through Apify (TikTok, Instagram) or Graph (Facebook Pages) and downloads the video and cover into R2, then transcribes it with Workers AI Whisper and draws 4×4 storyboard sheets with ffmpeg in a container (`media.ts`, `processor.ts`).
- Pages: `src/routes/_app/carousels.index.tsx` (list, polls every 5 s while a row converts), `carousels.new.tsx` (picker, `?account=` and `?post=`), `carousels.$conversionId.tsx` (converting checklist polled every 2 s, ready, failed). Copy for block reasons and error codes is in `src/components/carousel.tsx`.
- `GET /api/conversions/{id}/assets/{assetId}` streams a downloaded file to the owner with Range support (`src/lib/byte-range.ts`), and `GET /api/conversions/{id}/storyboards/{sheet}` a storyboard sheet. Anyone else gets 404.
- The ffmpeg container (`containers/media/`, run by `MediaProcessor` in `src/server/carousel/processor.ts`) builds and runs locally with Docker, which must be running. On Apple Silicon the first `vite dev` builds the `linux/amd64` image under emulation and can outlast the harness's server-start wait; run `docker build --platform linux/amd64 containers/media` once to warm the cache. Whisper (`AI`) has no local simulation, so it is `remote: true` and dev calls the real service on the YK Labs account.

## How to get to it (user POV)

Finish onboarding, then open `/carousels`. The sidebar has no entry for it until Phase 2 can make slides.

## Driving it with verify:flow

Look for the `✓` lines under "Video to carousel (fake Apify server)". The harness starts `scripts/fake-apify.ts`, which scrapes every video to `scripts/fixtures/talking.mp4`. It checks the empty state, the account chips, that a `@dana.studio` carousel stays selectable with Convert disabled and the reason linked by `aria-describedby`, 24 posts per page and "Show older videos", that `?post=` survives a reload, the converting checklist, the ready page's `<video>` loading 17 s from the asset route, the D1 rows and R2 bytes, a `Range: bytes=0-99` answer of 206, the Whisper transcript of the fixture, two sheets (16 frames, then 1) as JPEGs in R2 and on the page with black empty cells, clicking a transcript line to seek, a failure set in D1 and Try again (attempt 2), the "Converted" pill and Open conversion, 404 for another signed-in user and for no session, and Delete.

Before converting, the harness deletes the picked hub post's conversions and assets, since a run stopped midway leaves them and the Workflow would reuse the video instead of downloading it. `VERIFY_SHOTS` saves each state at 1280px and 390px.

## Real Apify (costs one actor run)

`VERIFY_APIFY_URL=https://www.tiktok.com/@<handle>/video/<id> npm run verify:flow` converts that public TikTok video through real Apify instead of the fixture. `.dev.vars` keeps the fake TikTok and Meta values, plus `APIFY_API_ORIGIN=https://api.apify.com` and the real `APIFY_API_TOKEN` copied from `npm run env:pull` (never print it). The harness points the picked post at the URL, checks the downloaded video, transcript and sheets against the scraped length, and prints the run's `usageTotalUsd`; the Workflow logs it too (`Apify run finished`). Keep to one or two runs per change.
