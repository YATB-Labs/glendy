# Public landing page

The marketing home page at `/` (`src/routes/index.tsx`) pitches `glendy` to solo TikTok and Instagram creators around turning every posted video into a swipeable carousel. All marketing copy, niche examples, placeholder quotes, and the qualitative engagement constant (`CAROUSEL_ENGAGEMENT_CLAIM`) live in `src/lib/site.ts`.

## Sub-features

- Sticky pill header with `GlendyLogo`, section jump links (`#how-it-works`, `#why-it-works`), `Log in`, and `Sign up`.
- Hero with the verbatim positioning headline (`siteConfig.tagline`), primary `Get started` CTA (`/signup`), and jump link to `#the-split`.
- Interactive 1-video-to-2-posts splitter (`#the-split`): three creator niche presets (`Studio tips`, `30s recipe`, `Creator log`), 5 swipeable slides per preset with `← Prev`, `Next →`, slide dots, and Left/Right arrow keyboard navigation, plus a `GlendyMark` connector that shifts from `idle` to `happy` when flipping slides and holds still under `prefers-reduced-motion`.
- 3-step `How it works`, 4-card `Why it works` bento grid (qualitative copy only; no unsourced percentage stats), explicitly marked social proof placeholder slots, final CTA, and footer links (`/privacy`, `/terms`, `/login`, `/signup`).

## How to get to it (user POV)

Open `/`, switch creator niches in `#the-split`, click or arrow-key through the generated carousel slides, and follow `Get started` to `/signup`.

## Driving it with verify:landing

With `vite dev` running, `LANDING_URL=http://localhost:<port> npm run verify:landing [-- <out-dir>]` opens `/` in headless Chrome at 1280×800 and 390×844. It checks zero horizontal overflow on desktop and mobile, lowercase `glendy` copy, absence of unsourced percentage claims, niche switching, slide wrap-around (`1 → 5` and `5 → 1`), keyboard arrow navigation, mascot mood reaction, `prefers-reduced-motion`, and `/signup`, `/login`, `/privacy`, and `/terms` navigation. Pass looks like 20 `✓` lines and `PASS: 20 checks`. With `<out-dir>`, it also writes desktop and mobile full-page PNGs, an interactive-state PNG, and desktop/mobile scroll-through `.mp4` + `-preview.gif` recordings.
