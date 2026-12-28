# App sidebar

`npm run verify:sidebar [-- <out-dir>]` starts its own `vite dev` on port 3187 (`VERIFY_PORT`) on a fresh local state with the fake `.dev.vars`. It needs installed Chrome, and ffmpeg when given an out dir. Design: [app-sidebar.md](../design/app-sidebar.md).

## What it checks

- A new user gets the open sidebar, with an icon beside each label. The toggle collapses it to a 64px rail with everything centred and nothing cut off.
- On a window 560px tall, the sections scroll and the account button stays in view.
- On the rail, each section keeps its accessible name and shows it as a tooltip on hover and on keyboard focus. The current page stays marked on every page.
- The rail survives navigation, a reload (the server's own HTML has it) and a visit to a page outside the app.
- A release published while the app is open brings What's new its unread dot, on the rail too, and doesn't open the drawer. The pill does.
- By keyboard, Tab reaches the toggle, every section, What's new and the account. Enter expands the sidebar and focus stays on the toggle.
- The account menu opens with Enter, moves with the arrows, Home, End and letters, and closes with Escape, Tab or a click elsewhere. It cuts a long email off, lists the languages on the current one, and says when a language can't be saved. It opens whole on the open sidebar, the rail, a short window and phones 390 and 320px wide. Picking Español and Log out work.
- With the editor's Text tool open at 1024, 1280 and 1440px, collapsing gives the board 176px.
- In Spanish, every label fits on one line. On a phone the top bar ignores the choice.

## The Support page

The run sets a made-up `VITE_PUBLIC_SUPPORT_EMAIL` and `VITE_PUBLIC_SUPPORT_BOOKING_URL`, then opens `/support` from the sidebar. It checks:

- Book a call opens the booking page in a new tab with no opener.
- In English, Spanish and Arabic, at 1280 and 390 px, the `mailto:` link, the booking link and its `rel`, the marked sidebar entry, and no sideways scroll.

`verify:flow` sets neither value. It checks that the sidebar has no Support entry and that `/support` answers 404.

## Evidence

With an out dir: `sidebar-expanded.png`, `sidebar-short.png`, `account-menu[-<where>].png`, `account-languages[-<where>].png`, `account-failed.png`, `rail.png`, `rail-tooltip.png`, `rail-keyboard.png`, `editor-<width>-expanded.png`, `editor-<width>-rail.png`, `es-expanded.png`, `es-rail.png`, `phone.png`, `support-<lang>-<width>.png`, and `walkthrough.mp4` and `support.mp4`, each with a GIF.
