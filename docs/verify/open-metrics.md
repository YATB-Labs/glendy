# Open metrics

`npm run verify:open-metrics [-- <out-dir>]` starts its own `vite dev` on port 3157 (`VERIFY_PORT`) on a fresh local state with the fake `.dev.vars`. It needs installed Chrome, and ffmpeg when given an out dir. `VERIFY_TABLE=1` also prints the newest D1 rows.

## What it checks

- The first read, on an empty database: the page shows zeros, and leaves the snapshot in KV and a row per day in D1.
- New rows in D1 don't show until the job runs, so a page view reads KV alone.
- A launch six days ago: all time, the day and the month are open. Week, 30 days and 90 days can't be chosen, and each names the night it opens. MCP calls have no count for the day, because the job didn't run the night before.
- A launch 200 days ago: `GET /cdn-cgi/local/scheduled?cron=0 0 * * *` runs the job. The dates of every range and of the period before it, and all ten numbers in each, equal a separate tally of the seeded days. The snapshot holds nothing but numbers and dates.
- Every account counts, also those at `example.com`. Left out: today, a blank board, a failed post and a canceled plan.
- After replies are deleted, as the 30-day prune does, a second run keeps their count in every range.
- The page, in every range: each card's number, change and base, no `NaN` or `Infinity`, a painted bar per period, and no sideways scroll at 1280, 390 and 360 px. A tapped bar's tooltip stays on the screen.
- Switching ranges sends no request and leaves the URL alone. The arrow keys move between ranges and along a chart.
- The "Updated" line, also on a copy three hours old.
- Every other language at `/<lang>/open` on a 360 px phone, in every range: no sideways scroll, no range label cut off, no `noindex`, and right to left the page mirrors and the charts' words read in order. `/es/open` is its own canonical page and links every language.
- Links from the landing page and the footer, the canonical URL and the sitemap.
- One copy for every visitor: for a request with a real session cookie, a Spanish language cookie, a French `Accept-Language` and a query, `/open` is byte for byte what an anonymous visitor gets, apart from the time it was rendered. `/changelog` carries the user's id for the same request, so the check can fail. `/open`, `/es/open` and `/api/open` answer `GET` and `HEAD` with the cache headers of `src/server/shared-page.ts`, no `Set-Cookie`, and no `Vary` on a cookie or a language.
- With `VITE_PUBLIC_OPEN_METRICS_SINCE` empty: `/open` and `/api/open` are 404 and `no-store`, nothing links to them, and the job writes nothing.

## Caching

Workers Cache doesn't run locally, so nothing here shows a `HIT`. After a deploy:

```sh
curl -sI https://glendy.example.com/open | grep -i 'cf-cache-status\|cache-control\|set-cookie\|vary'   # twice: MISS, then HIT
```

## Fixtures

Made-up creators over 200 days, who come back on later days, so that adding up days gives the wrong count of creators. It never reads or writes your local or production data.

The unit tests in `src/server/open-metrics.test.ts` cover what a run on one date can't: every range over a fixed 200 days, months of different lengths, and each range and comparison opening on its exact night over 181 nights.

## Evidence

With an out dir: `empty-desktop.png`, `landing-link.png`, and for desktop and mobile `early-*.png`, `early-day-*.png`, `open-*.png` (all time), `range-<id>-*.png` and `tooltip-*.png`, `<lang>-30d-*.png` and `<lang>-all-*.png` in Spanish, Japanese and Arabic, then `off-404.png`, `headers.txt`, and the recordings `desktop.mp4`, `phone.mp4`, `early-desktop.mp4` and `early-mobile.mp4`, each with a GIF.
