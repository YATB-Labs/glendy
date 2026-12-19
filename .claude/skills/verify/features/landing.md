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

The public page at `/` and its waitlist form.

Proof: `verify:landing` checks the headline and section headings against `landingCopy`, every image, and the hero art. Joining the waitlist twice keeps one lowercased row and sends one email.

Details: [docs/verify/landing.md](../../../../docs/verify/landing.md)
