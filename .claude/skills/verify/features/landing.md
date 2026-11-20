# Landing page

The public page at `/` (`src/routes/index.tsx`) sells one outcome to solo TikTok and Instagram creators: double the views for zero additional work, because Glendy turns every video into a carousel. All of its copy lives in `landingCopy` in `src/lib/site.ts`. The illustrations are inline SVG and CSS in `src/components/landing-art.tsx`, so the page loads no images.

## Sub-features

- Hero: the headline, the subhead, the "Double my views" CTA to `/signup`, and "See how it works" to `#how` (hidden on phones). The art shows a video passing the `thinking` mascot and coming out as a carousel. Its carousel slides deal out once on load.
- How it works and Why it works: each is a stack of full-screen cards (`PanelStack` in `src/routes/index.tsx`), three steps and four reasons. The cards are `position: sticky`, so while you scroll each next card slides up over the last. Under reduced motion they are plain cards one after another. The step cards hold dashed "Illustration goes here" slots. The audience-pockets reason draws two crowds that barely overlap.
- `landingCopy.carouselStat` is `null` until there is a citable source. When it is set, the "Carousels are having a moment" card shows the number with a link to its source. Never set it to an unsourced number.
- Social proof: three dashed cards, each badged "Placeholder", until real creator quotes exist.
- Final CTA: a brand-blue panel with the `happy` mascot and a second "Double my views" link.

## How to get to it (user POV)

Open `/` signed out, on a phone and on a laptop. Scroll to the end, then tap either CTA.

## Driving it

With `vite dev` running, `npm run verify:landing` opens `/` in headless Chrome at 1280px and 390px. It checks the headline and every section heading against `landingCopy`, the placeholder badges, the art's text alternative, that nothing scrolls sideways, that both CTAs reach `/signup`, that Privacy and Terms still render, that CSS animations stop under reduced motion, and that the how and why cards pin by default and not under reduced motion. Pass looks like 27 `✓` lines and exit 0. `npm run verify:landing -- <dir>` also saves full-page screenshots and a scroll-through recording per width as mp4 and GIF (needs `ffmpeg`). `LANDING_URL` overrides `http://localhost:3000`.

`npm run verify:flow` clicks the hero CTA on its way into sign-up, so it also covers the landing-to-signup step.

## Gotchas

- The checks read copy from `landingCopy`, so editing copy never breaks them. Adding or removing a section does: update the heading list in `scripts/verify-landing.ts` with it.
- `siteConfig.tagline` is printed on `public/og-image.png`. After changing it, run `npm run brand:assets`.
