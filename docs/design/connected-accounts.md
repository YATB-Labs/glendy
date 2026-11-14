# Managing connected accounts on /analytics

A creator sees every TikTok, Instagram and Facebook Page connected to the brand, can tell which ones are healthy, connects another, reconnects a broken one, and disconnects one. Mockups: [Glendy connected accounts](https://claude.ai/artifact/5WWChXjt7Zsaqq1LASX2mh).

## Where it sits

- A one-line **accounts strip** under the Analytics heading: the account avatars, a summary ("5 accounts · 1 needs you"), and a **Manage accounts** button.
- The button opens a **sheet** from the right (a native `<dialog>`, full width on phones). Esc, the close button and the backdrop close it. The page behind stays as it was.
- The sheet opens by itself when the OAuth callback sends the user back to `/analytics?platform=…`, so the result ("@dana.cooks is connected.") shows where the user started.

A sheet, not a new page: the app sidebar and settings arrive in other work, and the sheet keeps this change inside the analytics page.

## The sheet

One group per platform (TikTok, Instagram, Facebook), each ending in the existing "+ Add a … account" link (the same `/api/auth/{platform}` start route onboarding uses, with `return=app`). Each account row shows avatar, name, followers, a state, and its actions.

| State | Shown when | Row shows | Actions |
| --- | --- | --- | --- |
| Connected | `active`, all scopes, synced | "✓ Connected · Synced 3 min ago" | Disconnect |
| Importing | `active`, `lastSyncedAt` null | "Importing posts…" | Disconnect |
| Needs reconnect | `needs_reauth` or `revoked` | "Glendy lost access. Reconnect to keep syncing." | **Reconnect**, Disconnect |
| Missing permissions | `active`, a required scope not granted | "Missing: video.list. Reconnect and allow it." | **Reconnect**, Disconnect |

Reconnect runs the same connect flow for the account's platform. Connecting an account the brand already has reuses its connection row (`finishConnect`), so the row goes back to `active` and a new sync starts.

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

- `listAccounts(actor, { brandId? })` → `{ brand, platforms, accounts[] }`; each account has `connectionId`, `platform`, names, `status`, `health` (`ok | needs_reconnect | missing_scopes`), `missingScopes`, `lastSyncedAt`, and `disconnect` (`allowed | last_tiktok`).
- `startReconnect(actor, { brandId, connectionId, returnTo })` → `{ ok, authorizeUrl }` or `not_found | rate_limited`.
- `disconnectAccount(actor, { brandId, connectionId })` → `{ ok: true, revoked }` (idempotent: an already disconnected connection returns `ok`) or `not_found | last_tiktok`.

Server functions in `src/server/social/functions.ts` and the `/api/auth/{platform}?connection=…` start route are the adapters.

## Whimsy

One moment: the disconnect confirmation copy ("Its posts are tucked away if you ever come back."). Everything else stays plain.

## Open decisions

1. Keep hub posts after the last brand disconnects an account, or purge them (and their R2 covers) with a delay.
2. A `needs_reauth` TikTok counts toward "at least one TikTok". The alternative is requiring an active one, which would block disconnecting a healthy account while a broken one remains.
3. Meta's docs describe `oauth/revoke` for system user tokens but don't say it covers Business Integration tokens from Facebook Login for Business. Needs a live check.
