# Changelog and What's new

`npm run verify:changelog [-- <out-dir>]` starts its own `vite dev` on port 3153 (`VERIFY_PORT`) on a fresh local state with the fake `.dev.vars`. It needs installed Chrome, and ffmpeg when given an out dir.

## What it checks

- Before the first entry, `/changelog` says "No releases yet." and the app has no What's new pill.
- Publishing a slug again updates its entry.
- `/changelog/rss.xml` is `application/rss+xml`, passes `xmllint`, has one item per entry, newest first, each linking to `https://glendy.ai/changelog#<slug>`.
- `/sitemap.xml` lists `/changelog`. Signed out, `/changelog` renders with its canonical link and `og:url`.
- A `--draft` entry is omitted from signed-out `/changelog`, `/es/changelog`, RSS and What's new. `/changelog-draft-media/` is 404 with `private, no-store` when signed out. A signed-in customer does not see it. An internal admin listed in `INTERNAL_ADMIN_EMAILS` sees it labeled Draft on `/changelog`, with its images. `--release` then makes it public.
- Publishing puts an entry's image in R2, and `/site/changelog/` serves it.
- An image in an entry loads with its alt text on `/changelog` and in the drawer, fits a phone's screen, and has an absolute URL in the feed.
- A link in an entry is an `<a>` on `/changelog`, `/es/changelog` and `/ar/changelog`, in the drawer and in the feed. Only one to another site opens a new tab. A `javascript:` URL stays text.
- A category filter shows only that category's entries, and All shows every entry again.
- An entry with both videos gets Long-form and Short-form tabs: a lazy YouTube embed by default, an mp4 `<video>` on Short-form. An entry with no videos shows neither tabs nor a player.
- Read state (`profile.whats_new_seen_at`): for a user with an unread release, `/`, `/blog`, `/terms` and `/changelog` don't open the drawer and leave the release unread. The first app page then opens it by itself, with the 4 newest in-app releases, the newest expanded and focus on its close button. That saves the release as read and clears the dot. The drawer stays closed after a reload, on another device, and after leaving for `/changelog` and going back. A newer release opens it again. The same on a phone, where the drawer is full width.
- Escape returns focus to the pill, a click on the workspace closes the drawer, and See full changelog opens `/changelog`.
- A browser that kept the newest release as seen in `localStorage`, from before the server did, moves that to the server and doesn't open the drawer. One that kept an older release opens it.
- After an account connect, `/accounts` opens the Accounts sheet over the drawer. A click in the sheet and Escape close only the sheet.
- A new sign-up never sees the drawer, from the form through the welcome story and onboarding to the app and its next load, on a desktop and a phone. A watcher in the page records it even if it shows for a moment.
- Signed out, `/`, `/changelog`, `/login` and `/signup` don't open the drawer.
- Languages (`content/changelog/<slug>/<lang>.md`, read by `src/server/changelog.ts`): with no translated entry published, `/es/changelog` is `noindex` and names `/changelog`. Then it publishes the entry that `content/changelog/glendy-is-here/` translates. `/<lang>/changelog` shows it in each of its languages and the other entries in English, with its own canonical, hreflang links and `og:locale`, whatever the cookie says. The footer's language list moves between them, the Arabic pages mirror, and the Arabic app's drawer shows the entry in Arabic. `/en/changelog` is a 301 to `/changelog`, and the feed stays English.
- Versions: only the launch entry (v1.0) shows its version. With a later v1.1 entry published beside it, `/changelog` shows v1.0 on the launch entry and no version on any other, and in the drawer only the launch entry's date is followed by ` · v1.0`, on a desktop and a phone. The feed has no version.

## Fixtures

The run's D1 starts with no entries. The script checks that empty state, then writes six drafts to a temporary folder and publishes them with `npm run changelog:publish -- --persist-to <state>`. One draft has a YouTube long-form, an mp4 short-form, links and an image, and one is not in the app. The translated entry comes from its `en.md`. Its pictures are the ones beside your draft in `content/changelog/`, or the social card when there are none. A second draft, `verify-newer` (v1.1, one day later), is published with it for the version check. It never reads or writes your local or production changelog.

## Evidence

With an out dir: `changelog-desktop.png`, `changelog-filter.png`, `changelog-mobile.png`, `video-long.png`, `video-short.png`, `video-none.png`, `auto-open-desktop.png`, `drawer-open.png`, `drawer-image.png`, `image-mobile.png`, `drawer-expanded.png`, `escape-desktop.png`, `reload-desktop.png`, `auto-open-mobile.png`, `reload-mobile.png`, `read-mobile.png`, `accounts-sheet.png`, `accounts-sheet-closed.png`, `signup-welcome-*.png` and `signup-app-*.png` for desktop and mobile, `public-landing-desktop.png`, `public-landing-mobile.png`, `public-changelog-mobile.png`, `public-login-mobile.png`, `es-changelog-desktop.png`, `es-changelog-entry.png`, the same for `ar`, `ar-changelog-mobile.png`, `ar-drawer.png`, `version-changelog-desktop.png`, `version-changelog-mobile.png`, `version-drawer-desktop.png`, `version-drawer-mobile.png`, and `walkthrough.mp4`, `phone.mp4`, `signup-desktop.mp4`, `signup-mobile.mp4`, `languages.mp4` and `versions.mp4`, each with a GIF. Phone shots are at 1x: headless Chrome draws cross-origin iframes at 1x in 2x screenshots.
