# Open metrics

`npm run verify:open-metrics [-- <out-dir>]` starts its own `vite dev` on port 3157 (`VERIFY_PORT`) on a fresh local state with the fake `.dev.vars`. It needs installed Chrome, and ffmpeg when given an out dir. `VERIFY_TABLE=1` also prints the newest D1 rows.

## What it checks

- The first read, on an empty database: the page shows zeros, and leaves the snapshot in KV and a row per day in D1.
- New rows in D1 don't show until the job runs, so a page view reads KV alone.
- `GET /cdn-cgi/local/scheduled?cron=0 0 * * *` runs the job. The snapshot then has each expected number, 30 days of charts that end yesterday, and nothing but numbers and dates. Yesterday's D1 row keeps the levels (paying customers, revenue, MCP calls, weekly active creators).
- Left out: accounts at the excluded domain (`example.com`, in any case), today, a blank board, a failed post and a canceled plan. Auto-replies include every account.
- After replies are deleted, as the 30-day prune does, a second run keeps their count.
- The page: every card, the "Updated" line (also on a copy three hours old), hover and arrow keys on a chart, How we count, no sideways scroll at 1280, 390 and 360 px, and a tapped bar's tooltip that stays on the screen.
- Links from the landing page and the footer, the canonical URL and the sitemap.
- One copy for every visitor: for a request with a real session cookie, a Spanish language cookie, a French `Accept-Language` and a query, `/open` is byte for byte what an anonymous visitor gets, apart from the time it was rendered. `/changelog` carries the user's id for the same request, so the check can fail. `/open`, `/es/open` and `/api/open` answer `GET` and `HEAD` with the cache headers of `src/server/shared-page.ts`, no `Set-Cookie`, and no `Vary` on a cookie or a language.
- Without `VITE_PUBLIC_OPEN_METRICS_SINCE`: `/open` and `/api/open` are 404 and `no-store`, nothing links to them, and the job writes nothing.

## Caching

Workers Cache doesn't run locally, so nothing here shows a `HIT`. After a deploy:

```sh
curl -sI https://glendy.example.com/open | grep -i 'cf-cache-status\|cache-control\|set-cookie\|vary'   # twice: MISS, then HIT
```

## Fixtures

Made-up creators at `creators.example` over 45 days, and two excluded accounts at `example.com`. It never reads or writes your local or production data.

## Evidence

With an out dir: `empty-desktop.png`, `open-desktop.png`, `tooltip-desktop.png`, `landing-link.png`, `open-mobile.png`, `tooltip-mobile.png`, `off-404.png`, `headers.txt`, and `desktop.mp4` and `phone.mp4`, each with a GIF.
