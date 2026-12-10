---
paths:
  - 'src/routes/index.tsx'
  - 'src/components/landing-*.tsx'
  - 'src/components/founder.tsx'
  - 'src/components/waitlist-form.tsx'
  - 'src/components/carousel.tsx'
  - 'src/lib/landing-demo.ts'
  - 'src/lib/waitlist.ts'
  - 'src/server/waitlist/**'
  - 'src/server/showcase/**'
  - 'src/routes/api/showcase/**'
  - 'src/routes/site.$.ts'
  - 'src/server/site/**'
  - 'scripts/verify-landing.ts'
run:
  - npm run verify:landing
  - npm run verify:flow -- --features landing
---

# Landing page

The public page at `/` (`src/routes/index.tsx`) sells one outcome to solo TikTok and Instagram creators: double the views for zero additional work, because glendy turns every video into a carousel. Its copy lives in `landingCopy` in `src/lib/site.ts`. The demos run the app's own components (`src/components/landing-demo.tsx`) on real data from the showcase (`src/server/showcase/`), or on made-up data (`src/lib/landing-demo.ts`) when there is none.

## Sub-features

- Header: the logo, links to How it works (`#how`) and Who's building it (`#founder`, hidden on phones) and Join the waitlist to the hero's form (`#waitlist`).
- Hero: top-down. The headline, the subhead, the waitlist form, "See how it works" to `#how`, and a proof line with Thomas's photo (`founderPhoto` in `src/lib/site.ts`, also his avatar in the hero's feed phone and the founder letter) and his follower total (summed from `founderCounts` in `src/lib/site.ts`), centered. Under them, `HeroArt` (`src/components/landing-art.tsx`) plays all three steps at once: the showcase post's video clip in a phone dressed as a For You feed, the build demo in its compact form (`BuildDemo compact`, looping) inside glendy's turning blue glow ring (the `glow-ring` utility in `src/styles.css`) with the mascot perched on it saying what it is doing, and the showcase carousel posted in a second phone (`FeedPost bare`) to swipe, scroll or arrow through, with a counter, dots and a double-tap like. The phones stay ink and white so blue stays glendy's. Left to right from 1024px, stacked below.
- How it works: three full-screen cards (`PanelStack`) that pin as you scroll, plain under reduced motion. Step 1 is the video picker with the showcase account's latest videos (`listShowcasePosts`, covers from `/api/showcase/:id/cover`). Step 2 replays the showcase carousel's saved draft conversation through the editor's chat, slots and layer feed, starting with slide 1 being built. Step 3 is that carousel to swipe.
- The showcase: `SHOWCASE_ACCOUNT` ("platform:handle") and `SHOWCASE_CAROUSEL` (a carousel id) in `wrangler.jsonc`, overridable in `.dev.vars`. Only a still-connected account's videos with stored covers, and only its finished drafts with no photos, are shown. Without them the demos use made-up posts and the made-up "4 pasta mistakes" carousel.
- Waitlist: `WaitlistForm` (`src/components/waitlist-form.tsx`), an email field and Join the waitlist with a quiet Turnstile widget that shows only when Cloudflare needs an interaction. `joinWaitlistFn` (`src/server/waitlist/functions.ts`) limits each IP through `OTP_LIMITER` (key `<ip>:waitlist`, 5 a minute) and checks the Turnstile token, then `joinWaitlist` (`src/server/waitlist/join.ts`) stores the address lowercased in the `waitlist` table with its form (`hero` or `closing`). The first join sends "You're on the glendy waitlist" through the `EMAIL` binding (`sendWaitlistEmail` in `src/server/email.ts`). Joining again changes nothing, sends nothing, and returns the same answer. Once joined, the form becomes a line with the happy mascot. Errors come back as codes (`rate_limited`, `captcha_failed`) that `landingCopy.waitlist.errors` turns into copy.
- "Can't AI just build this for me?": a brand-blue band with Thomas's answer.
- Founder: a letter from Thomas (`src/components/founder.tsx`) with his profile picture (`founderPhoto`), served from R2 at `/site/founder/thomas.jpg` (`src/routes/site.$.ts` streams any key under `site/` in `glendy-media`, public and immutable), two showcase covers taped on, and his follower and video counts as stickers linking to his profiles. The counts are rounded down in `src/lib/site.ts`, which records the exact numbers and the date they were read.
- Final CTA: a brand-blue panel with the `happy` mascot, "Ready to get started?" and a second waitlist form.

## How to get to it (user POV)

Open `/` signed out, on a phone and on a laptop. Scroll the hero's slides, pick a video in step 1, watch step 2 build, swipe step 3, then tap Get started.

## Driving it

With the dev server running (`scripts/run-glendy`), `LANDING_URL=http://localhost:<port> npm run verify:landing` opens `/` in headless Chrome at 1280px and 390px. It checks the headline and every section heading against `landingCopy`, that no placeholder cards are left and every image loads, that the founder letter and both hero avatars show `founderPhoto` from R2 with an immutable cache header, the hero art's label, that its three panels fit the screen, that its slides scroll and that it names who builds it, picking a video in the picker demo and Convert scrolling to step 2, the build demo drawing layers as it plays, the swipe demo's Next, that nothing scrolls sideways, the header's Join the waitlist pointing at the hero's form, a waitlist form in the hero and the closing section, joining from the hero showing the joined line, Privacy and Terms, CSS animations stopping under reduced motion, the how cards pinning (and not under reduced motion), and the build demo showing the finished slides, still, under reduced motion. Pass looks like 48 `✓` lines and exit 0. `npm run verify:landing -- <dir>` also saves full-page screenshots and a scroll-through recording per width (needs `ffmpeg`).

`npm run verify:flow` joins the waitlist from the hero twice, once in capitals, and checks one lowercased `hero` row in D1 and exactly one confirmation email in the dev server log.

## Gotchas

- `networkidle` never comes on `/`: the waitlist form's Turnstile frame keeps polling. Wait for `load` instead.
- Each `verify:landing` run joins the waitlist twice, adding two `landing+…@example.com` rows to local D1 and two emails to the dev server log. The limit is 5 joins a minute per IP, so run it at most twice a minute.
- The checks read copy from `landingCopy`, so editing copy never breaks them. Adding or removing a section does: update the heading list in `scripts/verify-landing.ts` with it.
- To see the real showcase locally, the checkout's local D1 and R2 need the showcase account's posts and carousel, for example copied from a checkout that has them, with `SHOWCASE_CAROUSEL` set in `.dev.vars`.
- The founder photo is not in the repo. A checkout whose local R2 lacks `site/founder/thomas.jpg` shows broken images in the hero and the founder letter and fails the "every image loads" check; README's `MEDIA` row has the two commands that copy it from the real bucket.
- `siteConfig.name` and `siteConfig.tagline` are printed on `public/og-image.png`. After changing either, run `npm run brand:assets`.
