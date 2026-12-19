---
paths:
  - 'public/*'
  - 'src/lib/site.ts'
  - 'src/lib/mascot.ts'
  - 'src/components/glendy-mark.tsx'
  - 'src/components/legal.tsx'
  - 'src/routes/privacy.tsx'
  - 'src/routes/terms.tsx'
  - 'scripts/brand-assets.ts'
  - 'scripts/verify-mascot.ts'
run:
  - npm run verify:flow -- --features brand
  - npm run verify:mascot
---

# Brand assets and social tags

The Glendy mascot is the favicon, home-screen icon, social card, and in-app logo. Static files live in `public/`. The root `<head>` in `src/routes/__root.tsx` links them. `GlendyMark` (`src/components/glendy-mark.tsx`) draws the mascot as inline SVG from the geometry in `src/lib/mascot.ts`, with a `mood` and its animation. `GlendyLogo` in `src/components/ui.tsx` pairs it with the wordmark.

## Sub-features

- Favicons, `apple-touch-icon.png`, Android icons, and `site.webmanifest` at the `public/` root. Every icon is transparent, the touch icon included: MCP clients scrape it, and a white square showed behind the mascot there. iOS fills the corners black on the home screen, a tradeoff Thomas accepted. `src/server/mcp/protocol.test.ts` checks the corners.
- `theme-color`, Open Graph, and Twitter card tags with absolute `https://glendy.ai` URLs.
- `npm run brand:assets` draws the favicons, `favicon.ico`, the touch and Android icons, and the 1200x630 `public/og-image.png` from the mascot geometry and `siteConfig`. It first checks the geometry against the source art `public/brand/glendy-1024.png` (body and face IoU) and stops if the trace drifted.
- The name. The brand is "Glendy", from `siteConfig.name` in `src/lib/site.ts`. It is the `<title>`, `og:site_name`, the wordmark, the manifest `name`, and the OTP email sender. `src/lib/site.test.ts` keeps the manifest in step.
- The app's registered name, "Glendy AI" (`siteConfig.appName`). TikTok app review needs `/privacy` and `/terms` to state it, and to say in their opening paragraph that "we", "us" and "our" mean `siteConfig.company`.
- The mascot logo on the landing, auth, onboarding, and `/analytics` pages, with a hover wiggle that stops under reduced motion.
- Mascot moods. It blinks and breathes when idle, thinks on the `/carousels/$id` converting screen (`thinking`: it shapeshifts into a circle, a star, and a rounded rectangle while its eyes look around), hops when the video is ready (`happy`), and frowns on the failed screen (`error`). Under reduced motion every mood holds a still pose.
- `/dev/mascot`, a dev-only playground with every mood, the blend between moods, sizes, tones, and the trace over the source art. It 404s outside `vite dev`.

## How to get to it (user POV)

Open `/` and look at the tab icon, the header logo, and the hero mascot. Share the URL to see the card.

## Driving it with verify:flow

`npm run verify:flow` checks the head tags on `/` (including `<title>Glendy</title>` and `og:site_name`), the mascot `<svg data-mood="idle">` in the landing HTML, and a 200 with the right content type for each icon, the manifest, the OG image, and the source art. Look for the `Brand assets and social tags` `✓` lines.

## Driving the mascot

With `vite dev` running, `npm run verify:mascot` opens `/dev/mascot` in headless Chrome. It checks that every mood moves, that `animated={false}` and reduced motion hold still, and that the error shake plays once. Pass looks like 16 `✓` lines, `✓ no page errors`, and exit 0. `npm run verify:mascot -- <dir>` also records each mood and a mood switch as GIF and mp4 at 25 fps from a fake clock (needs `ffmpeg`). `MASCOT_URL` overrides `http://localhost:3000`.

## Gotchas

- `verify:flow` doesn't check how things look or move. After changing the geometry or a mood, open `/dev/mascot` and look at every mood, then run `npm run brand:assets` and open the PNGs.
- Some embedded browser previews throttle `requestAnimationFrame` in a background tab, so the mascot looks frozen there. Check motion in a focused tab or in headless Chrome with Playwright's `page.clock`.
- `og:image` always points at production, so a local share preview shows the deployed card, not your local file.
