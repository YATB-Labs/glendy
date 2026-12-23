---
paths:
  - 'src/server/styles/**'
  - 'src/routes/_app/styles.*'
  - 'src/routes/api/styles/**'
  - 'src/routes/starter-styles.$.ts'
  - 'src/components/styles.tsx'
  - 'src/components/style-*.tsx'
  - 'src/components/inspiration-carousels.tsx'
  - 'src/components/made-carousels.tsx'
  - 'src/components/carousel-viewer.tsx'
  - 'src/lib/styles.ts'
  - 'src/lib/style-session.ts'
  - 'scripts/run-glendy'
  - 'scripts/verify-styles.ts'
  - 'scripts/verify-share-style.ts'
run:
  - npm run verify:styles
  - npm run verify:flow -- --features carousels
---

# Carousel Styles

`/styles`: saved carousel styles with instructions and reference slides.

Proof: `verify:styles` checks `carousel_style`, its images and R2 after each step, and ends with both empty and no server errors (`105 checks`).

Details: [docs/verify/styles.md](../../../../docs/verify/styles.md)
