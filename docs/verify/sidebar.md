# App sidebar

`npm run verify:sidebar [-- <out-dir>]` starts its own `vite dev` on port 3187 (`VERIFY_PORT`) on a fresh local state with the fake `.dev.vars`. It needs installed Chrome, and ffmpeg when given an out dir. Design: [app-sidebar.md](../design/app-sidebar.md).

## What it checks

- A new user gets the open sidebar, with an icon beside each label. The toggle collapses it to a 64px rail with everything centred and nothing cut off.
- On the rail, each section keeps its accessible name and shows it as a tooltip on hover and on keyboard focus. The current page stays marked on every page.
- The rail survives navigation, a reload (the server's own HTML has it) and a visit to a page outside the app.
- What's new keeps its unread dot and opens its drawer. Log out works.
- By keyboard, Tab reaches the toggle, every section, What's new and Log out. Enter expands the sidebar and focus stays on the toggle.
- With the editor's Text tool open at 1024, 1280 and 1440px, collapsing gives the board 176px.
- In Spanish, every label fits on one line. On a phone the top bar ignores the choice.

## Evidence

With an out dir: `sidebar-expanded.png`, `rail.png`, `rail-tooltip.png`, `rail-keyboard.png`, `editor-<width>-expanded.png`, `editor-<width>-rail.png`, `es-expanded.png`, `es-rail.png`, `phone.png`, and `walkthrough.mp4` with a GIF.
