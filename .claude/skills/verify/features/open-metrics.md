---
paths:
  - 'src/server/open-metrics*.ts'
  - 'src/lib/open-metrics*.ts'
  - 'src/server/shared-page*.ts'
  - 'src/routes/open.tsx'
  - 'src/routes/api/open.ts'
  - 'src/components/day-bars.tsx'
  - 'src/components/site-footer.tsx'
  - 'src/i18n/urls.ts'
  - 'src/i18n/locales/en/openMetrics.ts'
  - 'scripts/verify-open-metrics.ts'
run:
  - npm run verify:open-metrics
---

# Open metrics

The public numbers at `/open` and `GET /api/open`: a daily job (`0 0 * * *`) that saves a row per UTC day in D1 (`open_metrics_day`) and one snapshot of every time range in KV, the page that reads only the snapshot, and the single copy of it that Cloudflare caches for every visitor.

Proof: `verify:open-metrics` runs the job through the Worker's `scheduled` handler and reads back the D1 rows and the KV snapshot. It checks every range (day, week, month, 30 days, 90 days, all time) and its comparison against a separate tally of 200 seeded days, on the page too, that a six-day-old launch keeps the longer ranges closed, that switching sends no request, that pruned replies stay counted, that a signed-in visitor gets the same page as everyone, with no cookie and no `Vary` on the visitor, and that a deployment without a launch day has no page, link or rows.

Not covered: whether Cloudflare's edge answers `HIT`. Workers Cache doesn't run locally. After a deploy, `curl -sI <origin>/open` twice and read `cf-cache-status`.

Details: [docs/verify/open-metrics.md](../../../../docs/verify/open-metrics.md)
