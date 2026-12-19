---
paths:
  - 'src/routes/_app/calendar.tsx'
  - 'src/components/calendar/**'
  - 'src/lib/calendar.ts'
  - 'src/components/accounts-sheet.tsx'
  - 'src/routes/_app.tsx'
  - 'scripts/verify-calendar.ts'
run:
  - npm run verify:flow -- --features calendar
---

# Content calendar

`/calendar`: every post in a month grid, a week, or a list, with per-account chips.

Proof: The empty month shows a + on each future day, posts land on their day, and the detail sheet retries a failed job.

Details: [docs/verify/calendar.md](../../../../docs/verify/calendar.md)
