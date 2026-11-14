# Analytics page

`/analytics` shows analytics for the viewer's first brand. It shows each connected account (TikTok, Instagram, Facebook Page) with its newest 24 posts: cover, caption, views, likes, comments, shares and date. A placeholder for the Meta and TikTok app reviews.

## Sub-features

- `brandOverview(actor, input)` in `src/server/analytics/overview.ts`: the brand's visible connections (`active`, `needs_reauth`, `revoked`) and each account's newest posts joined to their latest metric snapshot. `getBrandOverview` in `functions.ts` is the server function the route loader calls.
- `postCover(actor, postId)` and `GET /api/posts/$postId/cover`: streams the cover from R2 (`MEDIA`) to a user who owns a brand that can see the post; 404 otherwise.
- Empty states: no accounts connected, and an account whose import hasn't finished ("Importing your posts…").
- A "Needs reconnect" badge on a connection that isn't `active`.
- The app sidebar from the `_app` layout (`src/routes/_app.tsx`): the `NAV` entries, Analytics active, Publish locked with a "Soon" pill, the account and Log out. Below `md` it becomes a top bar. Design notes are in `docs/design/app-sidebar.md`.

## How to get to it (user POV)

Finish onboarding with at least one account connected and land on `/analytics`.

## Driving it with verify:flow

After onboarding, `verify:flow` checks the heading and brand name, the account sections with their post counts (`TikTok @dana.kim:24,…,Facebook Dana's Bakery:4`), a 200 for every cover on the page, and a 404 for a cover fetched without a session. The "App sidebar" group then checks the nav entries and their states, the account email, and the top-bar layout at 390px wide. Look for the `✓` lines after "finishing onboarding lands on /analytics".

## Gotchas

- `src/server/analytics/overview.ts` imports `cloudflare:workers` and `db`. Client routes import only server functions from `functions.ts` and types from `overview.ts`; a value import of `overview.ts` breaks the client build.
- In `npm run dev`, Tailwind may not pick up classes in a new or heavily changed route until the dev server restarts. `npm run build` is unaffected.
