# App sidebar

The signed-in app has one shell: a sidebar on wide screens and a top bar on phones. It lets a creator move between pages and log out.

## Information architecture

| Entry     | Path         | State                                          |
| --------- | ------------ | ---------------------------------------------- |
| Analytics | `/analytics` | Live. The posts and connected-accounts page.   |
| Publish   | `/publish`   | Live. Uploads media and posts it to a connected account. |
| Carousels, Carousel Styles | `/carousels`, `/styles` | Live. |
| Uploads | `/uploads` | Live. The brand's photo library. See [media-library.md](media-library.md). |
| Auto replies | `/replies` | Only while `COMMENT_AUTO_REPLY_ENABLED` is `"true"`. Rules that answer Instagram comments, and their activity. See [auto-replies.md](auto-replies.md). |

- The entries come from one list, `NAV` in `src/routes/_app.tsx`. A new page is one line in that list.
- An entry's `to` is typed against the route tree, so a wrong path fails typecheck. An entry with `soon: true` instead shows a "Soon" pill and is not a link.
- Connected-profile management stays inside Analytics. It gets no entry.
- A flagged entry is added to the list in `AppShell` from the `_app` loader (`getAppNav`), not hidden with CSS. With the flag off the entry is absent and `/replies` is not found, so nothing leaks.

## Layout and routing

- `src/routes/_app.tsx` is a pathless layout. It owns the `guard('app')` check, the sidebar, and an `<Outlet />`. URLs do not change.
- A signed-in page is a file under `src/routes/_app/`. `analytics.tsx` moves there and loses its own header and log-out code. Its content is unchanged.
- Publish is `src/routes/_app/publish.tsx` and serves `/publish`, flat like `/analytics`.

## Behavior

- **Active state.** TanStack Router's `Link` sets `aria-current="page"` on the entry for the current route. The style keys off that attribute: `brand-50` fill and `brand-700` text. Inactive entries are `zinc-600`.
- **Wide screens (`md` and up).** A 15rem column that stays in view as the page scrolls. Logo at the top, entries below, account at the bottom: display name, email, and a Log out button.
- **Carousel editor.** The sidebar stays beside the editor's tool rail. Nothing hides or collapses it.
- **Phones.** The same elements reflow into a sticky top bar. The logo and Log out share the first row. The entries sit in a scrollable row below. No drawer and no hamburger, because with two entries a drawer only adds a tap.
- **Locked entries.** Grey text with a "Soon" pill. They are plain text, not links, so they are not focusable and do nothing on click. Screen readers read the label and "Soon".

## Whimsy

The logo's existing hover wiggle is the shell's one moment. The sidebar adds none, so it never competes with the page content.

## Headless-first

The shell holds no data and no business logic. Log out calls the existing Better Auth client, as the old header did.
