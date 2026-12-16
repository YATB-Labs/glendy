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

`/calendar` (first in the sidebar, "Content calendar") shows every post made through glendy, one item per post (`listPosts`), in a month grid, a week of stacks, or a list. Phones (below `md`) show the week as a strip of days with the picked day's posts, never the month grid. A post opens a sheet (`getPost`): its files, the caption with Copy, a row per account with its status, View post, Try again (`retryPostAccount`) or Reconnect (opens the accounts sheet), then Open in editor for a glendy carousel and Download.

## Sub-features

- The URL holds everything (`calendarSearch` in `src/lib/calendar.ts`): `view` (calendar, list), `range` (month, week), `date` (YYYY-MM-DD, today when unset), and the filters `accounts`, `statuses`, `sources`. The loader fetches the visible days a day wider each side; the browser puts each post on its local day after hydration, and marks today.
- A post sits on its scheduled day and time when it has one, else when it was made; scheduled posts show a hollow Scheduled dot. Today and every later day has a **+** that opens the composer (a future day starts it on Schedule at 9:00 AM that day). While a scheduled post is due, the page reloads every 3 s until it posts.
- A month cell shows two posts and "+N more", a popover of the whole day. Over the calendar the filters are account chips and a status legend; over the list, a Picker each for accounts, status and source, and Clear. The list pages with Load more (`nextCursor`).
- Empty: the same calendar with nothing on it; today holds the mascot and "+ New post", which opens the composer (`features/publish.md`). With no account connected, the filter row is one "+ Connect an account" chip, and today offers Connect an account; both open the accounts sheet.
- While a post is posting, the page reloads its data every 3 s; an open sheet reads its post again every 3 s while an account is still going.
- Thumbnails: a file through `GET /api/media/{id}/file` without a signature (the owner's session, Range support, `?download=1`), a carousel still drawing its slides through `/api/exports/{id}/images/0`, a video as a play tile.

## How to get to it (user POV)

Finish onboarding and click Content calendar in the sidebar.

## Driving it with verify:flow

`--features calendar` runs the TikTok and Meta connects and "Publishing", then "Content calendar" (`scripts/verify-calendar.ts`). Before the first post, "Publishing" opens `/calendar` and finds today's mascot and New post (`calendar-empty`). The calendar block makes an Instagram carousel the fake refuses (`/__fake/instagram/fail-carousel`), then checks: today's month cell shows 2 posts and "+N more", whose popover lists every post with the refused one as Didn't post (`calendar-month`); the @dana.kim chip puts its id in `?accounts=` and leaves its TikTok post; Week stacks all of today's posts (`calendar-week`); List groups them under Today (`calendar-list`); the Status picker puts `failed` in `?statuses=` and leaves the refused post; its sheet shows the three photos, Copy and the refused row with Try again (`calendar-detail`); Try again makes a second job that posts, and the row turns Posted with its link (`calendar-detail-retried`). At 390 px the week strip has today picked with its posts below and no month grid (`calendar-phone-390`), and a post opens as a bottom sheet (`calendar-detail-phone-390`). The "No account needed" block (also run by `--features calendar`) checks the no-accounts chip (`calendar-no-accounts`).
