# Managing connected accounts on /analytics

A creator sees every TikTok, Instagram and Facebook Page connected to the brand, can tell which ones are healthy, connects another, reconnects a broken one, and disconnects one. Mockups: [Glendy connected accounts](https://claude.ai/artifact/5WWChXjt7Zsaqq1LASX2mh).

## Where it sits

- A one-line **accounts strip** under the Analytics heading: the account avatars, a summary ("5 accounts · 1 needs you"), and a **Manage accounts** button.
- The button opens a **sheet** from the right (a native `<dialog>`, full width on phones). Esc, the close button and the backdrop close it. The page behind stays as it was.
- The sheet opens by itself when the OAuth callback sends the user back to `/analytics?platform=…`, so the result ("@dana.cooks is connected.") shows where the user started.

A sheet, not a new page: the app sidebar and settings arrive in other work, and the sheet keeps this change inside the analytics page.

## The sheet

One group per platform (TikTok, Instagram, Facebook), each ending in the "+ Add a … account" picker (the same one onboarding uses, with `return=app`). Each account row shows avatar, name, followers, a state, and its actions.

| State | Shown when | Row shows | Actions |
| --- | --- | --- | --- |
| Connected | `active`, all scopes, synced | "✓ Connected · Synced 3 min ago" | Disconnect |
| Importing | `active`, `lastSyncedAt` null | "Importing posts…" | Disconnect |
| Needs reconnect | `needs_reauth` or `revoked` | "Glendy lost access. Reconnect to keep syncing." | **Reconnect**, Disconnect |
| Viewing off | `active`, viewing was picked but not granted | "Viewing posts is off: Instagram didn't allow it. Reconnect and allow it …" | **Reconnect**, Disconnect |
| Posting off | `active`, publishing was picked but not granted | "Posting is off: Instagram didn't allow it. Reconnect and allow publishing …" | **Reconnect**, Disconnect |

With the picker on, every active TikTok and Instagram row also lists its **access switches** (below).

Health compares the grant with what the person picked, not with everything glendy could ask for: a view-only account is healthy. Comment replies are left out of health; `/replies` shows their state.

Reconnect runs the same connect flow for the account's platform and asks for the features the connection already has, minus any the platform no longer offers (a flag turned off). Connecting an account the brand already has reuses its connection row (`finishConnect`), so the row goes back to `active` and a new sync starts.

## Choosing what glendy may do

The picker ships with comment auto-replies: while `COMMENT_AUTO_REPLY_ENABLED` is off, `connectOptions` offers each
platform only its default selection (viewing and posting), so each card is a single "+ Add …" button, account rows
have no access switches, and Reconnect asks for viewing and posting whatever the connection picked (`reconnectAsk`), as
before. With the flag on, connecting TikTok or Instagram opens a picker before the platform's
consent screen. The person picks any non-empty selection of the following, except that on Instagram View posts is
always on (ticked, labelled "Always on", and its Accounts switch stays on): a reply rule picks one of the account's
posts, and the Meta app has a configuration only for selections with it (`REQUIRED` in `features.ts`).

| Choice | Platforms | Starts | Adds |
| --- | --- | --- | --- |
| View posts | TikTok, Instagram | on | TikTok `user.info.profile`, `user.info.stats`, `video.list`; Instagram `instagram_manage_insights` |
| Publish posts | TikTok (while `TIKTOK_PUBLISH_ENABLED` is on), Instagram | on | TikTok `video.publish` (and `video.upload`); Instagram `instagram_content_publish` |
| Manage comments | Instagram, while `COMMENT_AUTO_REPLY_ENABLED` is on | off | `instagram_manage_comments`, `instagram_manage_messages` |

- Every connect also asks for what identifies the account: TikTok `user.info.basic`, Instagram `instagram_basic`. A grant
  without it is refused with `missing_scope`. A picked feature the person turned off on the consent screen connects, and
  the account shows what's off.
- glendy asks for exactly the selection, never more. TikTok takes the scopes in its `scope` parameter. Meta ignores
  scopes, so each Instagram selection has its own login configuration (`metaConfigId` in `src/server/social/meta.ts`,
  the four in `docs/app-review/meta.md`). A selection whose configuration isn't set can't be asked for: the picker says
  "Instagram can't give glendy that mix yet" and turns Continue off, and the start route answers `not_found`.
- Facebook Pages have no picker yet: "+ Add a Facebook Page" is a link that asks for the one Pages configuration.
- The selection is stored with the OAuth state (`oauth_state_feature`, single use) and checked again at the callback: a
  feature turned off since the start is dropped, so a grant only ever narrows.
- glendy records only what it asked for and the platform granted. For Meta it reads the token's real permissions
  (`debug_token`, falling back to `/me/permissions`); when both list nothing (unproven for system user tokens), it assumes
  the configuration's permissions, as before the lookup existed, except comment replies, which need Meta's word.
- While `COMMENT_AUTO_REPLY_ENABLED` is on, a reconnect stores the latest grant: the connection keeps one token, so the
  latest grant is what that token can do, and a permission unticked on the consent screen reads as off. While it is off,
  the stored scopes are the union of every grant the connection has had, as before the picker. The selection, saved per connection
  (`social_connection_feature`), decides what each feature may use: `effectiveScopes` and `grantedScopes` narrow the
  stored scopes to it, and the SQL gates (`viewGranted`, `repliesGranted`, the token picker) add `featureChosen`. A
  connection from before the picker has no selection; its scopes alone decide, as they did. Comment replies are the
  exception: their scopes are never carried over, so only the latest grant can turn them on.
- With the flag off, a permission the person declines on a reconnect's consent screen stays in the stored scopes, so
  glendy treats it as granted until the platform refuses a call, as on `main`.
- Without "View posts" a brand sees the account but not its posts, covers or metrics, and the sync imports no posts
  unless another connection to the account holds the grant (`viewGranted`, `syncTarget`).
- **Access switches.** While the picker is on, each active TikTok or Instagram row in the Accounts sheet lists its
  features with one switch each, like a system settings pane. Each feature has a state (`accessOf` in `features.ts`):
  `on` (picked and granted), `off` (granted, switched off in glendy), `ask` (not granted) or `declined` (picked, but the
  latest grant left it out). Switching off changes only glendy's picks, and the last pick stays on, since a connection
  with none reads as one from before the picker. Switching on an `off` feature is instant too (viewing starts a sync,
  replies wait for Meta's subscription confirmation, as a connect does). Switching on an `ask` or `declined` one
  reconnects asking for the picks plus that feature, never fewer. When that selection has no configuration, the switch
  is off and says why. A connection whose own selection can't be asked for any more (its configuration was removed, or a
  flag turned part of it off) keeps "Reconnect: choose access", the picker.
- **Locked screens** (picker on). A page that needs a feature an account doesn't have says so where the feature would be,
  with one button that turns it on the same way the switch does (`AllowButton` and `useSwitchFeature` in
  `src/components/access.tsx`): "Turn on …" when the grant covers it, "Allow …" to the platform otherwise, and nothing
  when glendy can't ask for that selection (the copy then points to Accounts).
  - Posts: an account without View posts shows "glendy can't see these posts yet" with Allow View posts.
  - Publish: an account without posting is dimmed with Allow posting (or Turn on), which comes back to `/publish`
    (`returnTo: 'publish'`). When no account can post, a banner says so and the composer below it is inert.
  - Auto replies: see `docs/design/auto-replies.md`; replies switched off in glendy turn on again without asking Meta.
- Coming back from the platform, the callback adds `missing=…` with the picked features the platform left out
  (`completeConnect` returns `missing`, picker on only), and the notice says "Instagram didn't give glendy Publish
  posts, so it's off."
- With the picker off, a feature used later without its grant asks for a reconnect with that feature added: `/publish`
  links to a reconnect with the connection's features plus posting, or to Posts (its Accounts sheet) when that selection
  has no configuration.

## Disconnect

- **Confirm inline**, in the row: "Disconnect @dana.kim? Glendy stops syncing it and its posts leave your analytics. You can reconnect anytime to bring them back." with **Keep it** and a red **Disconnect**. No second dialog on top of the sheet.
- **Posts (default):** the brand stops seeing the account's posts and covers right away. The posts stay on the shared `social_account` hub, because another brand can connect the same account and because reconnecting brings the history back at once. Purging hub data once no brand connects an account is a follow-up for Thomas to decide (see "Open decisions").
- **Tokens:** the connection moves to `disconnected`, and the existing trigger deletes its sealed tokens. Before that, the platform token is revoked when nothing else in Glendy still uses that grant:
  - TikTok `POST /v2/oauth/revoke/` disconnects the app from the TikTok account, so it runs only when no other active connection (any brand) is to the same account.
  - Meta `GET /oauth/revoke` invalidates the login's system user token, which covers every asset shared in that login, so it runs only when no other active connection holds the same token.
  - Revoking is best effort. A failure is logged and the disconnect still succeeds; the local tokens are gone either way.

## TikTok is required

A brand must keep at least one TikTok account. Disconnecting the brand's last live TikTok connection fails with `last_tiktok`, checked inside the same `UPDATE` so two concurrent disconnects can't both pass. The sheet explains it before the user tries: the last TikTok row's Disconnect opens "TikTok is Glendy's home base, so a brand keeps at least one TikTok account. Add another TikTok account first, then disconnect this one." The TikTok group's "+ Add a TikTok account" link sits right below it.

## Operations (headless)

All in `src/server/social/accounts.ts`, taking `{ userId }` and an owned brand:

- `listAccounts(actor, { brandId? })` → `{ brand, platforms, options, accounts[] }`; `options` lists each platform's available selections (`combos`) and its default. Each account has `connectionId`, `platform`, names, `status`, `features`, `access` (each feature's `state`, `allow`, `required` and `removable`, or null while the picker is off), `reconnectable`, `health` (`ok | needs_reconnect | missing_scopes`), `missingScopes`, `missingFeatures`, `lastSyncedAt`, and `disconnect` (`allowed | last_tiktok`).
- `startConnect(actor, { platform, brandId, returnTo, features? })` (in `connect.ts`) → `{ ok, authorizeUrl }` or `not_found | rate_limited`. A selection the platform can't ask for exactly now is `not_found`.
- `startReconnect(actor, { brandId, connectionId, returnTo, features? })` → the same; without `features`, the connection's own.
- `setFeature(actor, { brandId, connectionId, feature, on, returnTo? })` → `{ ok: true }`, `{ ok: true, authorizeUrl }` when the platform must be asked, or `not_found | required | last_feature | unavailable | rate_limited`. Only while the picker is on; idempotent.
- `disconnectAccount(actor, { brandId, connectionId })` → `{ ok: true, revoked }` (idempotent: an already disconnected connection returns `ok`) or `not_found | last_tiktok`.

Server functions in `src/server/social/functions.ts` and the `/api/auth/{platform}?connection=…` start route are the adapters.

## Whimsy

One moment: the disconnect confirmation copy ("Its posts are tucked away if you ever come back."). Everything else stays plain.

## Open decisions

1. Keep hub posts after the last brand disconnects an account, or purge them (and their R2 covers) with a delay.
2. A `needs_reauth` TikTok counts toward "at least one TikTok". The alternative is requiring an active one, which would block disconnecting a healthy account while a broken one remains.
3. Meta's docs describe `oauth/revoke` for system user tokens but don't say it covers Business Integration tokens from Facebook Login for Business. Needs a live check.
