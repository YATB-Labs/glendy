# Changelog and What's new

`npm run verify:changelog [-- <out-dir>]` starts its own `vite dev` on port 3153 (`VERIFY_PORT`) on a fresh local state with the fake `.dev.vars`. It needs installed Chrome, and ffmpeg when given an out dir.

## What it checks

- Before the first entry, `/changelog` says "No releases yet." and the app has no What's new pill.
- Publishing a slug again updates its entry.
- `/changelog/rss.xml` is `application/rss+xml`, passes `xmllint`, has one item per entry, newest first, each linking to `https://glendy.ai/changelog#<slug>`.
- `/sitemap.xml` lists `/changelog`. Signed out, `/changelog` renders with its canonical link and `og:url`.
- Publishing puts an entry's image in R2, and `/site/changelog/` serves it.
- An image in an entry loads with its alt text on `/changelog` and in the drawer, fits a phone's screen, and has an absolute URL in the feed.
- A category filter shows only that category's entries, and All shows every entry again.
- An entry with both videos gets Long-form and Short-form tabs: a lazy YouTube embed by default, an mp4 `<video>` on Short-form. An entry with no videos shows neither tabs nor a player.
- A new user's What's new pill has the Unread dot. The drawer opens over `/posts` with the 4 newest in-app releases and the newest expanded. Opening it clears the dot, and the dot stays cleared after a reload. Escape returns focus to the pill, a click on the workspace closes it, and See full changelog opens `/changelog`. On a phone the drawer is full width.

## Fixtures

The run's D1 starts with no entries. The script checks that empty state, then writes six drafts to a temporary folder and publishes them with `npm run changelog:publish -- --persist-to <state>`. One draft has a YouTube long-form, an mp4 short-form and an image, and one is not in the app. It never reads or writes your local or production changelog.

## Evidence

With an out dir: `changelog-desktop.png`, `changelog-filter.png`, `changelog-mobile.png`, `video-long.png`, `video-short.png`, `video-none.png`, `sidebar-unread.png`, `drawer-open.png`, `drawer-image.png`, `image-mobile.png`, `drawer-expanded.png`, `sidebar-read.png`, `drawer-mobile.png`, and `walkthrough.mp4` with a GIF. Phone shots are at 1x: headless Chrome draws cross-origin iframes at 1x in 2x screenshots.
