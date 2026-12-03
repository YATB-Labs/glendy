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
| Missing permissions | `active`, viewing's scopes not all granted | "glendy needs your profile and insights. Connect again and allow every permission …" | **Reconnect**, Disconnect |
| Posting off | `active`, publishing was picked but not granted | "Posting is off: Instagram didn't allow it. Reconnect and allow publishing …" | **Reconnect**, Disconnect |

Health compares the grant with what the person picked, not with everything glendy could ask for: a view-only account is healthy. Comment replies are left out of health; `/replies` shows their state.

Reconnect runs the same connect flow for the account's platform and asks for the features the connection already has, minus any the platform no longer offers (a flag turned off). Connecting an account the brand already has reuses its connection row (`finishConnect`), so the row goes back to `active` and a new sync starts.

## Choosing what glendy may do

"+ Add a … account" opens a small picker before the platform's consent screen:

| Choice | Platforms | Starts | Asks for |
| --- | --- | --- | --- |
| View posts | all | on, locked | TikTok `user.info.basic`, `user.info.profile`, `user.info.stats`, `video.list`; Instagram `instagram_basic`, `instagram_manage_insights`; Pages `pages_show_list`, `pages_read_engagement`, `business_management` |
| Publish posts | all; TikTok only while `TIKTOK_PUBLISH_ENABLED` is on | on | TikTok `video.publish` (and `video.upload`); Instagram `instagram_content_publish`; Pages `pages_manage_posts` |
| Manage comments | Instagram, only while `COMMENT_AUTO_REPLY_ENABLED` is on and `META_INSTAGRAM_REPLIES_CONFIG_ID` is set | off | `instagram_manage_comments`, `instagram_manage_messages` |

- The picker is a plain GET form to `/api/auth/{platform}` with `feature=` values, inside a `<details>`, so it works before hydration. It always sends `feature=view`.
- TikTok takes the scopes in its `scope` parameter. Meta ignores scopes: each selection maps to its own login configuration (`metaConfigId` in `src/server/social/meta.ts`, listed in `docs/app-review/meta.md`).
- The selection is stored with the OAuth state (`oauth_state_feature`, single use) and checked again at the callback: a feature turned off since the start is dropped.
- glendy records only what it asked for and the platform granted. For Meta it reads the token's real permissions (`debug_token`, then `/me/permissions`), because a person can turn some off on the consent screen. The stored scopes describe the stored token, so a new connect replaces them rather than merging. The selection is saved per connection (`social_connection_feature`).
- Viewing is required: a grant without it is refused with `missing_scope`. A partial grant of the other features connects, and the account shows what's off.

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

- `listAccounts(actor, { brandId? })` → `{ brand, platforms, options, accounts[] }`; `options` lists each platform's offered features. Each account has `connectionId`, `platform`, names, `status`, `features`, `health` (`ok | needs_reconnect | missing_scopes`), `missingScopes`, `missingFeatures`, `lastSyncedAt`, and `disconnect` (`allowed | last_tiktok`).
- `startConnect(actor, { platform, brandId, returnTo, features? })` (in `connect.ts`) → `{ ok, authorizeUrl }` or `not_found | rate_limited`. A feature the platform can't offer now is `not_found`.
- `startReconnect(actor, { brandId, connectionId, returnTo, features? })` → the same; without `features`, the connection's own.
- `disconnectAccount(actor, { brandId, connectionId })` → `{ ok: true, revoked }` (idempotent: an already disconnected connection returns `ok`) or `not_found | last_tiktok`.

Server functions in `src/server/social/functions.ts` and the `/api/auth/{platform}?connection=…` start route are the adapters.

## Whimsy

One moment: the disconnect confirmation copy ("Its posts are tucked away if you ever come back."). Everything else stays plain.

## Open decisions

1. Keep hub posts after the last brand disconnects an account, or purge them (and their R2 covers) with a delay.
2. A `needs_reauth` TikTok counts toward "at least one TikTok". The alternative is requiring an active one, which would block disconnecting a healthy account while a broken one remains.
3. Meta's docs describe `oauth/revoke` for system user tokens but don't say it covers Business Integration tokens from Facebook Login for Business. Needs a live check.
