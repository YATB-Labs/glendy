# App sidebar

The signed-in app has one shell: a sidebar on wide screens and a top bar on phones. It lets a creator move between pages and log out.

## Information architecture

| Entry     | Path         | State                                          |
| --------- | ------------ | ---------------------------------------------- |
| Analytics | `/posts` | Live. The posts and connected-accounts page.   |
| Publish   | `/publish`   | Live. Uploads media and posts it to a connected account. |
| Carousels, Carousel Styles | `/carousels`, `/styles` | Live. |
| Uploads | `/uploads` | Live. The brand's photo library. See [media-library.md](media-library.md). |
| Auto replies | `/replies` | Only while `COMMENT_AUTO_REPLY_ENABLED` is `"true"`. Rules that answer Instagram comments, and their activity. See [auto-replies.md](auto-replies.md). |
| Videos | `/videos` | Only while the `video-editing` flag is on for the user. Video projects: their files and finished cuts. |
| Support | `/support` | Only when the deployment sets `VITE_PUBLIC_SUPPORT_EMAIL` and `VITE_PUBLIC_SUPPORT_BOOKING_URL`. Email the founder or book a call. |

- The entries come from one list, `NAV` in `src/routes/_app.tsx`. A new page is one line in that list.
- An entry's `to` is typed against the route tree, so a wrong path fails typecheck. An entry with `soon: true` instead shows a "Soon" pill and is not a link.
- Connected-profile management stays inside Analytics. It gets no entry.
- A flagged entry is added to the list in `AppShell` from the `_app` loader (`getAppNav`), not hidden with CSS. With the flag off the entry is absent and `/replies` is not found, so nothing leaks.

## Layout and routing

- `src/routes/_app.tsx` is a pathless layout. It owns the `guard('app')` check, the sidebar, and an `<Outlet />`. URLs do not change.
- A signed-in page is a file under `src/routes/_app/`. `analytics.tsx` moves there and loses its own header and log-out code. Its content is unchanged.
- Publish is `src/routes/_app/publish.tsx` and serves `/publish`, flat like `/posts`.

## Behavior

- **Active state.** TanStack Router's `Link` sets `aria-current="page"` on the entry for the current route. The style keys off that attribute: `brand-50` fill and `brand-700` text. Inactive entries are `zinc-600`.
- **Wide screens (`md` and up).** Expanded, a 15rem column that stays in view as the page scrolls. Logo at the top, entries below, account at the bottom.
- **Icon rail.** From `md` up, the button beside the logo collapses the sidebar to a 4rem rail and expands it again. Every section has an icon, `icon` in `NAV`, beside its label. On the rail the label becomes the icon's tooltip, on hover and on keyboard focus, so the link keeps its name (`RAIL_LABEL` in `src/components/ui.tsx`). What's new keeps its unread dot, and the account becomes its avatar.
- **Account.** One button with the creator's initial and name (`src/components/account-menu.tsx`). Its menu shows the email, Language, Notifications (for someone with the `video-editing` flag, because today's notifications are all about videos) and Log out. Language replaces the menu with the list of languages. On the rail and on phones the button is the initial alone, and on phones the menu opens down.
- **Remembering it.** The choice is per browser, in the `glendy_sidebar_collapsed` cookie. The server sets and reads it (`src/server/sidebar.ts`, `getAppNav`), so a reload draws the right width at once. It starts expanded.
- **Styling it.** `<aside data-rail>` turns on the `rail:` variant in `src/styles.css`, for itself and everything inside it. The variant does nothing below `md`.
- **Carousel editor.** The sidebar, open or as the rail, stays beside the editor's tool rail. Nothing hides it. Collapsing it gives the board 176px.
- **Phones.** The same elements reflow into a sticky top bar. The logo and the account share the first row. The entries sit in a scrollable row below. No drawer and no hamburger, because with two entries a drawer only adds a tap.
- **Locked entries.** Grey text with a "Soon" pill. They are plain text, not links, so they are not focusable and do nothing on click. Screen readers read the label and "Soon".

## Whimsy

The logo's existing hover wiggle is the shell's one moment. The sidebar adds none, so it never competes with the page content.

## Headless-first

The shell holds no data and no business logic. Log out calls the existing Better Auth client, as the old header did.
