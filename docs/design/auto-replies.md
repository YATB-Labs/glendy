# Auto replies

A person comments a keyword (or anything) on the creator's Instagram post. glendy posts a reply the creator wrote under
the comment, sends that person one private message with an optional link, or both. "Ask first" sends a button first and
the link after the tap. Instagram only.

Ported from socialqueue's replies (YK-Labs-Inc/socialqueue PRs #36 to #45, `docs/studio-ux/ig-keyword-replies-plan.md`),
without Studio, Connect, organizations, the vault or Flagship.

## Flag

`COMMENT_AUTO_REPLY_ENABLED` (wrangler var, `src/server/replies/flag.ts`). `"false"` in `wrangler.jsonc` until Meta
approves `instagram_manage_comments` and `instagram_manage_messages`. While it is off:

- The sidebar has no "Auto replies" entry, and `/replies` is not found for a signed-in user. Signed out, it redirects
  to `/login` like every other app page, because the `_app` guard runs first; nothing is shown either way.
- Connecting Instagram never offers "Manage comments", and a start that asks for it is `not_found`.
- The webhook POST answers 200 and ignores the delivery. Sends stop at their next check.
- No comment or message permission is ever requested.

## Information architecture

| Path | What |
| --- | --- |
| `/replies` | The brand's Instagram accounts with their replies state, each account's rules, and the Activity tab. |
| `/replies/new` | The rule editor, with a live preview. `?connection=&media=` preselects an account and a post. |
| `/replies/$ruleId` | The same editor for a saved rule. |

## Headless-first

Every page reads and writes through operations in `src/server/replies/`, each with a zod input, an explicit actor and
typed error codes. `functions.ts` holds the server function adapters. The webhook route only verifies the request and
hands the parsed delivery to `webhook.ts`.

## Allow replies

Replies need `instagram_manage_comments` and `instagram_manage_messages`. They exist only in the four comment login
configurations (`META_INSTAGRAM_*COMMENTS_CONFIG_ID`, `docs/app-review/meta.md`), so the approved Instagram configuration
never holds them.

- A person gets them by picking "Manage comments" when connecting Instagram, or with **Allow replies** on `/replies` for
  an account already connected. Allow replies is a targeted reconnect that asks for exactly the connection's features
  plus `replies` (`allowReplies` in `src/server/replies/access.ts`); the callback returns to `/replies`. When that
  selection has no configuration, the account offers no Allow replies and points to Change access instead.
- Both permissions must be in Meta's actual grant. A partial grant connects the account as usual and leaves replies off.
- With both, glendy calls `POST /{ig-id}/subscribed_apps` with `subscribed_fields=comments,messages,messaging_postbacks`
  (always all three), with the connection's own token. `social_connection.replies_subscription_pending` is set before the
  call and cleared only on Meta's confirmation (`src/server/replies/subscription.ts`). A failure never fails the connect.

Each Instagram account on `/replies` shows one state, derived on every read (`repliesState`):

| State | When | Shows | Action |
| --- | --- | --- | --- |
| Replies on | Active, both permissions, subscription confirmed | "glendy can answer comments on @x." | |
| Not confirmed | Active, both permissions, marker still set | "Instagram hasn't confirmed comment notifications for @x yet." | Try again (`retryRepliesSubscription`) |
| Replies off | Active, a permission missing | "glendy needs permission to answer comments on @x." | Allow replies |
| Needs reconnect | Not active | "Instagram access ended. Reconnect @x and its replies pick up where they left off." | Reconnect, keeping its features |

Two notes sit under the accounts, as notes and not errors: Instagram sends comments only for public professional
accounts, and private replies need "Allow access to messages" on in the Instagram app.

Disconnecting never revokes a Meta token that another live connection still holds: one login's token covers every
account shared in it, and the same account can be connected in two brands (`revocableToken`).
