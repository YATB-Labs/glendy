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
