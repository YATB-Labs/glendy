---
paths:
  - 'src/routes/_app/calendar.tsx'
  - 'src/components/calendar/**'
  - 'src/components/file-viewer.tsx'
  - 'src/lib/calendar.ts'
  - 'src/components/accounts-sheet.tsx'
  - 'src/routes/_app.tsx'
  - 'scripts/verify-calendar.ts'
run:
  - npm run verify:flow -- --features calendar
  - npm run verify:handoff
---

# Content calendar

`/calendar`: every post in a month grid, a week, or a list, with per-account chips. A day's + and **+ New** start a post or a carousel, and a planned carousel shows on its day.

Proof: The empty month shows a + on today and each future day, posts land on their day, and the detail sheet retries a failed job. `verify:handoff` drives the menu, the prompt with its day, and the planned card until it is scheduled.

Details: [docs/verify/calendar.md](../../../../docs/verify/calendar.md)
