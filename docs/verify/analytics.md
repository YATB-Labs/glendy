# Analytics page

`/analytics` shows analytics for the viewer's first brand. It shows each connected account (TikTok, Instagram, Facebook Page) with its newest 24 posts: cover, caption, views, likes, comments, shares and date. A placeholder for the Meta and TikTok app reviews.

## Sub-features

- `brandOverview(actor, input)` in `src/server/analytics/overview.ts`: the brand's visible connections (`active`, `needs_reauth`, `revoked`) and each account's newest posts joined to their latest metric snapshot. `getBrandOverview` in `functions.ts` is the server function the route loader calls.
- Convert to carousel on each post card: `brandOverview` returns each post's `blocked` reason (`blockReason` from `src/lib/carousel.ts`) and the brand's `conversionId`. A video's button is a link to `/carousels/new?account=…&post=…`, which selects it in the picker, where the creator picks a style and converts (see carousels.md). A converted post links there with **Open conversion**. A carousel, photo or text post shows the button disabled with a short reason (`BLOCK_SHORT` in `src/components/carousel.tsx`) linked by `aria-describedby`.
- `postCover(actor, postId)` and `GET /api/posts/$postId/cover`: streams the cover from R2 (`MEDIA`) to a user who owns a brand that can see the post; 404 otherwise.
- Empty states: no accounts connected, and an account whose import hasn't finished ("Importing your posts…").
- A "Needs reconnect" badge on a connection that isn't `active`.
- **Refresh posts** in the header: `syncPosts` in `src/server/sync/refresh.ts` behind `refreshPosts` (`src/server/sync/functions.ts`) and the MCP tool `sync_posts`. It refreshes the filtered account, or every one, then polls `pollPostSyncs` (`listPostSyncs`, also the MCP tool `list_post_syncs`) with the returned `syncId`s until none is running, and reloads the route. Every sync is a row in `account_sync`, the ledger and the dedupe lock (one `running` row per account, enforced by a partial unique index), and its id is the `ACCOUNT_SYNC` instance id. An account with a running sync joins it, one that synced within 5 minutes is `recent`, and one whose last sync failed within 5 minutes is `failed`. `listPostSyncs` reads the ledger, not Workflows. The cron `0 13,18,23 * * *` (`src/server/cron.ts`) runs `syncConnectedAccounts` over every account with an active View posts connection.
- Connected accounts (`docs/design/connected-accounts.md`): the accounts strip and its **Manage accounts** sheet. `listAccounts`, `startReconnect` and `disconnectAccount` in `src/server/social/accounts.ts`; `getAccounts` and `disconnect` in `src/server/social/functions.ts`; reconnect goes through `/api/auth/{platform}?brand=…&return=app&connection=…`. Disconnect revokes the token at the fake TikTok (`POST /v2/oauth/revoke/`) or fake Meta (`GET /oauth/revoke`) when no other connection uses it; both fakes list what they revoked at `GET /__fake/revoked`.
- Access switches in the Accounts sheet (flag on): one per feature. Off, or on again while the grant covers it, changes only glendy's picks; on without the grant reconnects asking for the picks plus that feature. An account without "View posts" shows no posts, covers or metrics anywhere (`viewGranted()` in `src/server/social/features.ts`), and `/posts` says "View posts is off" for it.
- The app sidebar from the `_app` layout (`src/routes/_app.tsx`): the `NAV` entries, Posts active, "Auto replies" while `COMMENT_AUTO_REPLY_ENABLED` is on, the account and Log out. Below `md` it becomes a top bar. Design notes are in `docs/design/app-sidebar.md`.

## How to get to it (user POV)

Finish onboarding, with or without a connected account, and land on `/analytics`.

## Driving it with verify:flow

After onboarding, `verify:flow` checks the heading and brand name, the account sections with their post counts (`TikTok @dana.kim:24,…,Facebook Dana's Bakery:4`), a 200 for every cover on the page, a 404 for a cover fetched without a session, Convert to carousel enabled on a `@dana.kim` video, and Convert disabled with its short reason on every Facebook Page post (carousel, photo, link, text). The "App sidebar" group then checks the nav entries and their states, the account email, and the top-bar layout at 390px wide. Look for the `✓` lines after "finishing onboarding lands on /mcp, and /posts shows the brand".

Under "Refreshing posts", it deletes @dana.kim's newest post and backdates the `account_sync` rows of @dana.kim and @dana.studio (and their `last_synced_at`) an hour in D1. First it swaps @dana.cooks' sealed token for junk, filters to @dana.cooks and clicks **Refresh posts**: "Couldn't refresh. Try again in a minute." shows within seconds (the poll reads the `failed` ledger row, which has an error code), and the token is put back. Then it filters to @dana.kim and clicks again: the button reads "Syncing…", the video is back without a reload, @dana.kim's `last_synced_at` moved and @dana.studio's didn't. The ledger has one complete `refresh` row for @dana.kim, and a second click changes nothing (the cooldown). Last it backdates the ledger rows of the other accounts and calls `GET /cdn-cgi/local/scheduled?cron=0+13,18,23+*+*+*`, waits for each to have a complete `cron` row, and checks @dana.kim (synced minutes ago) and @dana.cooks (a failed row within 5 minutes, so the cron reports it `failed`) got none. Screenshots: `posts-refresh-failed`, `posts-refresh-syncing`, `posts-refreshed`.

Then, under "Managing connected accounts on /analytics", it opens the sheet and checks each account's state, disconnects @dana.cooks from a second tab (D1 row `disconnected`, tokens deleted, TikTok revoked), disconnects @dana.makes and revokes its Meta login token, which no other connection holds after onboarding re-shared @dana.studio in a newer login (its covers then 404), sets @dana.studio to `needs_reauth` in D1 and reconnects it through the sheet, and disconnects the Facebook Page with a revoke. It first disconnects connections left by earlier `verify+…` users in local D1, so the TikTok grant is unused by anyone else.

## Gotchas

- Each account's posts hang off the shared `social_account` hub. Disconnecting hides them from the brand; it doesn't delete them.

- `src/server/analytics/overview.ts` imports `cloudflare:workers` and `db`. Client routes import only server functions from `functions.ts` and types from `overview.ts`; a value import of `overview.ts` breaks the client build.
- In `npm run dev`, Tailwind may not pick up classes in a new or heavily changed route until the dev server restarts. `npm run build` is unaffected.
- Locked screens (flag on): Posts shows "glendy can't see these posts yet" with Allow or Turn on View posts for an account without it; the composer greys an account without posting with Reconnect; a return that left a picked feature out says "<Platform> didn't give glendy <feature>, so it's off."
