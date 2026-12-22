# Instagram and Facebook Page connect (Meta)

On the Connect step, a user connects Instagram professional accounts and Facebook Pages through the Glendy Meta app's Facebook Login for Business: Meta's Instagram API with Unified Login for Instagram, and a Pages configuration for Facebook. One login can share several accounts; each becomes its own connection, and each starts the same import as TikTok (`docs/verify/tiktok.md`): the profile, every post with its metrics snapshot, and each cover copied into R2.

## Sub-features

- Operations in `src/server/social/connect.ts`: `startConnect(actor, input)` returns the URL to open, `completeConnect(actor, input)` exchanges the code and saves every shared account. `connect-flow.ts` is the browser adapter behind `/api/auth/{instagram,facebook}` and their `/callback` routes.
- `src/server/social/meta.ts`: the login URL with the `config_id` for the person's selection (`metaConfigId`: one variable per Instagram selection of view posts, publish posts and manage comments, see `docs/app-review/meta.md`; `META_PAGES_CONFIG_ID` for Pages), the code exchange for a system user token that never expires, `/me/assigned_instagram_accounts` plus `/{ig-id}` for Instagram, `/me/accounts` for Pages.
- The permission picker (`ConnectPicker` in `src/components/connect-card.tsx`, `src/server/social/features.ts`): any non-empty selection, always with View posts on Instagram; a selection whose configuration variable is empty is disabled, never widened; "Manage comments" only while `COMMENT_AUTO_REPLY_ENABLED` is on. The callback records the scopes Meta really granted (`debug_token`, falling back to `/me/permissions`) and the connection's features; a partial grant still connects. Pages have no picker.
- Comment replies' Graph calls (`metaSubscribeReplies`, `metaReplyToComment`, `metaPrivateReply`, `metaPrivateButtonReply`, `metaLinkMessage`) are mapped in [replies.md](replies.md).
- Instagram account ids exceed `Number.MAX_SAFE_INTEGER`; the client quotes numeric ids before parsing.
- Messages on the card: connected (several names joined), cancelled, nothing shared (`no_accounts`), already connected, expired.
- Import (`src/server/sync/account-sync.ts`, one sync client per platform): Instagram reads `/{ig-id}/media` 25 at a time plus `/{media-id}/insights` (views, reach, saved, shares, `facebook_views`, and the totals that add Facebook and ads, as the Instagram app shows) for each post. A snapshot's view, like and comment counts are the totals, with Instagram's own counts and the Facebook views beside them. A post not shared to Facebook has no Facebook views, and one that can't report totals keeps its Instagram-only counts; a Page reads `/{page-id}/published_posts` with the Page's own token. Reaction and comment totals on Page posts need `pages_read_user_content`; without it the import keeps the posts and stores those counts as null. Page views and reach need `read_insights`.

## Driving it with verify:flow (fake Meta)

`npm run verify:flow` starts `scripts/fake-meta.ts` on port 3102 and needs `META_AUTH_ORIGIN` at `http://localhost:3102`, as `.dev.vars.example` sets. The fake offers Pages for the configuration id `fake-pages-config` and Instagram accounts (`@dana.studio`, `@dana.makes`, both with 17-digit ids) for the Instagram ones (`FAKE_META_CONFIGS`). Its consent page lists each configuration's permissions as checkboxes, so a test can grant only part of them, and it answers `debug_token` and `/me/permissions` with what was granted. On Instagram the picker shows View posts ticked and locked ("Always on"), since every Instagram selection includes it. Look for the `✓` lines under "Connecting Instagram and Facebook Pages", including the three import checks (30 and 3 Instagram posts, 4 Page posts, with covers and snapshots).

## Driving it against real Meta (manual, needs the human)

1. **App role.** In Development mode only people with a role on the Glendy Meta app (App roles → Roles) can connect. Facebook sign-in works for an admin. Instagram sign-in needs the account added as an Instagram Tester and the invite accepted (instagram.com → Settings → Apps and websites → Tester Invites).
2. **The app's setup.** Both configurations exist under Facebook Login for Business → Configurations, and `https://dev.glendy.ai/api/auth/{instagram,facebook}/callback` are in its Valid OAuth Redirect URIs.
3. **Start the app.** `npm run env:pull` (Infisical `dev` holds the tunnel URL and the Glendy app's `META_APP_ID` and `META_APP_SECRET`), `npm run dev`, and `cloudflared tunnel --config ~/.cloudflared/glendy-dev.yml run`. Sign in at `https://dev.glendy.ai` and open `/onboarding/connect`. A finished user is sent to `/analytics`; for a local retest, set `profile.onboarding_completed_at` back to null.
4. **Connect.** The human clicks "+ Add an Instagram account" or "+ Add a Facebook Page", signs in to Meta (password and 2FA are theirs), and picks the **business portfolio that already owns the asset**. If Meta says the account "is not in this portfolio … it will be shared", the portfolio is the wrong one: continuing adds the asset to it. Instagram sign-in opens in a popup.
5. **Prove it in D1.** It's done when the card says "… is connected." Check the saved rows:

```sh
npx wrangler d1 execute DB --local --json --command "select a.platform, a.platform_account_id, a.handle, a.display_name, a.follower_count, c.status, c.scopes, t.access_expires_at, t.refresh_token from social_account a join social_connection c on c.social_account_id = a.id join connection_token t on t.connection_id = c.id where a.platform in ('instagram','facebook')"
```

Expect the full 17-digit Instagram id, `status = active`, the configuration's permissions in `scopes`, and a null `access_expires_at` and `refresh_token`. The import is done when `social_account.last_synced_at` is set; then count `post`, `post.cover_key` and `post_metric_snapshot` rows for the account. To re-run an import without the Meta dialog, POST `{"params":{"accountId":"<social_account.id>"}}` to `http://localhost:3000/cdn-cgi/local/explorer/api/workflows/glendy-account-sync/instances`; `GET …/instances/<id>` shows each step and its error. To test a fresh connect again, delete the hub row: `delete from social_account where platform = 'facebook' and platform_account_id = '<id>'`.

## Gotchas

- Meta's dialog may answer "<business> cannot onboard customers at this time" once and work on retry. Retry before changing the configuration.
- A Pages configuration can't be "Instagram Login Compatible", so the Facebook card only offers Facebook sign-in.
- Meta records each shared asset under the chosen portfolio; remove a test connection from Meta under Business Settings → Integrations.
