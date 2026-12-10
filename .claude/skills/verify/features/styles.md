---
paths:
  - 'src/server/styles/**'
  - 'src/routes/_app/styles.*'
  - 'src/routes/api/styles/**'
  - 'src/components/styles.tsx'
  - 'src/components/style-*.tsx'
  - 'src/components/inspiration-carousels.tsx'
  - 'src/components/made-carousels.tsx'
  - 'src/components/carousel-viewer.tsx'
  - 'src/lib/styles.ts'
  - 'src/lib/style-session.ts'
  - 'scripts/verify-styles.ts'
  - 'scripts/verify-share-style.ts'
run:
  - npm run verify:styles
  - npm run verify:flow -- --features carousels
---

# Carousel Styles

On `/styles` (labelled **Carousel Styles**) a creator keeps saved styles: a title, free-form instructions, and up to 20 reference slides (JPEG, PNG or WebP, 10 MB each). Design: `docs/design/styles.md`.

## Sub-features

- Operations in `src/server/styles/styles.ts` (`listStyles`, `getStyle`, `createStyle`, `updateStyle`, `deleteStyle`, `addStyleImage`, `removeStyleImage`, `reorderStyleImages`, `styleImageKey`); `functions.ts` holds the server functions the pages call. Tables `carousel_style` and `carousel_style_image` (`drizzle/0012_carousel_style.sql`). Limits, error codes, their copy, and `imageSize()` are in `src/lib/styles.ts`.
- `POST /api/styles/{styleId}/images/{imageId}` takes a file as the raw body (headers `content-type`, `x-file-name`) and stores it in R2 at `brands/{brandId}/styles/{styleId}/{imageId}`; `GET` on the same path streams it to the owner. Anyone else gets 404.
- A library card's fan (`listStyles` `fan`) alternates uploaded images with the first slide of each ready inspiration carousel, up to three.
- Starter styles (`src/server/styles/starters.ts`): five ready-made styles whose slides live in `public/starter-styles/<slug>/`. `saveBrand` (`src/server/brands.ts`) adds them to a new brand. Each copy has `carousel_style.starter_slug` (unique per brand), and its image rows carry `asset:/starter-styles/<slug>/slide-NN.jpg#<imageId>` keys: the image route redirects them to the static file, removal never touches R2, and `styleSnapshot` hands the draft model the shared R2 copy at `starter-styles/<slug>/slide-NN.jpg`, which `npm run starters:r2` (`--remote` for production) puts there. `listStyles` returns `starters`, the ones the brand lacks, and `restoreStarters` (server fn `addStarters`) adds them back; the library shows them under **Starter styles** with Add and Add all.
- Inspiration carousel cards (`src/components/inspiration-carousels.tsx`) show one row of previews sized by the card's container width, with "+N" when slides don't fit, and a ⋯ menu holding Open on the platform and Remove from style. Clicking a ready card opens `CarouselViewer` (`src/components/carousel-viewer.tsx`): a right side sheet from 640px, a bottom sheet below.
- Made in glendy (`src/components/made-carousels.tsx`, operations in `src/server/styles/made-carousels.ts`, table `carousel_style_carousel`): carousels made in glendy, saved into a style from Share's **Save as style** tab or the section's **Add a carousel** dialog. A link names the carousel and its revision; the slides are that revision's export, so the card shows Drawing… until the export is ready. Up to 10 a style. `verify:flow`'s Share: Save as style block (`scripts/verify-share-style.ts`) drives both entry points and Remove from style.
- Pages: `src/routes/_app/styles.index.tsx` (library and empty state), `styles.new.tsx` (nothing is created until the first change), `styles.$styleId.tsx` (the editor). `src/components/styles.tsx` draws them; `src/lib/style-session.ts` is the editor's working copy: debounced saves of only the changed fields, three uploads at a time with Retry, and one queue for removals and the slide order.

## How to get to it (user POV)

Finish onboarding, then open **Carousel Styles** in the sidebar.

## Driving it

`npm run verify:styles` (Chrome, its own `vite dev` on the `BETTER_AUTH_URL` port). Run `npm run starters:r2` once per checkout first: it checks local R2 holds the 43 shared starter slides. It signs up a fresh user, fills the About you and Brand steps, and marks onboarding complete in D1 because finishing it needs a connected account. Then at 1280px: the five seeded starters in catalog order with their slugs and slides, a starter slide's redirect to its static file, deleting Editorial Spotlight with the "add it back" confirmation, the Starter styles shelf offering it, Add restoring it first in the library and outlined, deleting Scrapbook Editorial from its card's ⋯ menu (focus on Keep it, Escape keeps it, Delete style stays on the library) and adding it back, a repeated add as a no-op, and an empty library offering all five; then the empty state; New style and typing a title (the URL becomes `/styles/<id>` and the whole title arrives); uploading a PNG, a JPEG and a WebP it renders at run time; reordering by two drags (no Earlier or Later buttons exist) and by an arrow key on a focused tile; instructions; a reload showing all of it in order; a GIF and a 12 MB PNG refused with the doc's copy; removing a slide; the library card; deleting with the inline confirmation. At 390px it creates, uploads, edits and deletes again, then Add all brings back all five starters. After each step it checks `carousel_style`, `carousel_style_image` and the R2 keys, and at the end that both are empty and the server logged no errors. Pass looks like `verify-styles passed: 105 checks`.

`VERIFY_MEDIA=<dir>` sets where it writes `desktop.webm`, `phone.webm`, a screenshot of every state, and the fixtures (default `$TMPDIR/glendy-verify/styles-<timestamp>`, outside the repo). `VERIFY_VITE_CONFIG=<file>` starts vite with another config, such as one with `remoteBindings: false` when there is no Cloudflare token.
