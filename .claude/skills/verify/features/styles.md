# Carousel Styles

On `/styles` (labelled **Carousel Styles**) a creator keeps saved styles: a title, free-form instructions, and up to 20 reference slides (JPEG, PNG or WebP, 10 MB each). Design: `docs/design/styles.md`.

## Sub-features

- Operations in `src/server/styles/styles.ts` (`listStyles`, `getStyle`, `createStyle`, `updateStyle`, `deleteStyle`, `addStyleImage`, `removeStyleImage`, `reorderStyleImages`, `styleImageKey`); `functions.ts` holds the server functions the pages call. Tables `carousel_style` and `carousel_style_image` (`drizzle/0012_carousel_style.sql`). Limits, error codes, their copy, and `imageSize()` are in `src/lib/styles.ts`.
- `POST /api/styles/{styleId}/images/{imageId}` takes a file as the raw body (headers `content-type`, `x-file-name`) and stores it in R2 at `brands/{brandId}/styles/{styleId}/{imageId}`; `GET` on the same path streams it to the owner. Anyone else gets 404.
- A library card's fan (`listStyles` `fan`) alternates uploaded images with the first slide of each ready inspiration carousel, up to three.
- Inspiration carousel cards (`src/components/inspiration-carousels.tsx`) show one row of previews sized by the card's container width, with "+N" when slides don't fit, and a ⋯ menu holding Open on the platform and Remove from style. Clicking a ready card opens `CarouselViewer` (`src/components/carousel-viewer.tsx`): a right side sheet from 640px, a bottom sheet below.
- Pages: `src/routes/_app/styles.index.tsx` (library and empty state), `styles.new.tsx` (nothing is created until the first change), `styles.$styleId.tsx` (the editor). `src/components/styles.tsx` draws them; `src/lib/style-session.ts` is the editor's working copy: debounced saves of only the changed fields, three uploads at a time with Retry, and one queue for removals and the slide order.

## How to get to it (user POV)

Finish onboarding, then open **Carousel Styles** in the sidebar.

## Driving it

`npm run verify:styles` (Chrome, its own `vite dev` on the `BETTER_AUTH_URL` port). It signs up a fresh user, fills the About you and Brand steps, and marks onboarding complete in D1 because finishing it needs a connected account. Then at 1280px: the empty state; New style and typing a title (the URL becomes `/styles/<id>` and the whole title arrives); uploading a PNG, a JPEG and a WebP it renders at run time; reordering by two drags (no Earlier or Later buttons exist) and by an arrow key on a focused tile; instructions; a reload showing all of it in order; a GIF and a 12 MB PNG refused with the doc's copy; removing a slide; the library card; deleting with the inline confirmation. At 390px it creates, uploads, edits and deletes again. After each step it checks `carousel_style`, `carousel_style_image` and the R2 keys, and at the end that both are empty and the server logged no errors. Pass looks like `verify-styles passed: 82 checks`.

`VERIFY_MEDIA=<dir>` sets where it writes `desktop.webm`, `phone.webm`, a screenshot of every state, and the fixtures (default `$TMPDIR/glendy-verify/styles-<timestamp>`, outside the repo). `VERIFY_VITE_CONFIG=<file>` starts vite with another config, such as one with `remoteBindings: false` when there is no Cloudflare token.
