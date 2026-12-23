---
paths:
  - 'src/routes/index.tsx'
  - 'src/components/landing-*.tsx'
  - 'src/components/founder.tsx'
  - 'src/components/carousel-editor/live-slots.tsx'
  - 'src/lib/agent-actor.ts'
  - 'src/components/carousel.tsx'
  - 'src/lib/landing-demo.ts'
  - 'src/lib/landing-yatb.ts'
  - 'src/lib/landing-yatb/**'
  - 'public/landing/**'
  - 'src/components/platform-badge.tsx'
  - 'src/server/showcase/**'
  - 'src/routes/api/showcase/**'
  - 'src/routes/site.$.ts'
  - 'src/server/site/**'
  - 'public/agents/**'
  - 'scripts/verify-landing.ts'
  - 'scripts/verify-landing-fit.ts'
run:
  - npm run verify:landing
  - npm run verify:flow -- --features landing
---

# Landing page

The public page at `/` and its links to sign-up.

Proof: `verify:landing` checks the headline and section headings against `src/i18n/locales/en/landing.ts`, every image, the agent board, step 1's URL and Copy URL, steps 2 to 5 (TikTok as Soon, post now and schedule), the shared board card, the Coming soon auto-replies phone, and the Free and Monthly tiers and their prices. Get started free opens sign-up. First, in WebKit (Safari's engine) and Chrome at 1440, 1280 and 390 px, it checks on every frame that each of the headline's agents fits its pill and the screen, and that no agent label, logo, image or text on the page is cut off.

Details: [docs/verify/landing.md](../../../../docs/verify/landing.md)
