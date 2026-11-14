# App sidebar

The signed-in app has one shell: a sidebar on wide screens and a top bar on phones. It lets a creator move between pages and log out.

## Information architecture

| Entry     | Path         | State                                          |
| --------- | ------------ | ---------------------------------------------- |
| Analytics | `/analytics` | Live. The posts and connected-accounts page.   |
| Publish   | none yet     | Locked. Shows a "Soon" pill and is not a link. |

- The entries come from one list, `NAV` in `src/routes/_app.tsx`. A new page is one line in that list.
- When the Publish route lands, swap `{ label: 'Publish', soon: true }` for `{ label: 'Publish', to: '/publish' }`. The `to` value is typed against the route tree, so a wrong path fails typecheck.
- Connected-profile management stays inside Analytics. It gets no entry.

## Layout and routing

- `src/routes/_app.tsx` is a pathless layout. It owns the `guard('app')` check, the sidebar, and an `<Outlet />`. URLs do not change.
- A signed-in page is a file under `src/routes/_app/`. `analytics.tsx` moves there and loses its own header and log-out code. Its content is unchanged.
- Publish is built on the `publish-poc/*` branches as `src/routes/app_.publish.tsx`. To get the shell, it moves to `src/routes/_app/publish.tsx` and serves `/publish`, flat like `/analytics`.

## Behavior

- **Active state.** TanStack Router's `Link` sets `aria-current="page"` on the entry for the current route. The style keys off that attribute: `brand-50` fill and `brand-700` text. Inactive entries are `zinc-600`.
- **Wide screens (`md` and up).** A 15rem column that stays in view as the page scrolls. Logo at the top, entries below, account at the bottom: display name, email, and a Log out button.
- **Phones.** The same elements reflow into a sticky top bar. The logo and Log out share the first row. The entries sit in a scrollable row below. No drawer and no hamburger, because with two entries a drawer only adds a tap.
- **Locked entries.** Grey text with a "Soon" pill. They are plain text, not links, so they are not focusable and do nothing on click. Screen readers read "Publish Soon".

## Whimsy

The logo's existing hover wiggle is the shell's one moment. The sidebar adds none, so it never competes with the page content.

## Headless-first

The shell holds no data and no business logic. Log out calls the existing Better Auth client, as the old header did.
