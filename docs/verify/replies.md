# Comment auto-replies

Behind the server-side PostHog flag `comment-auto-reply`. The end-to-end harness enables it with
`COMMENT_AUTO_REPLY_ENABLED=true` in `.dev.vars`. On `/replies` a creator
allows replies on an Instagram account, writes rules (all posts, one post or the next post; keywords or any comment; excluded words), and sees what
each matched comment got on `/replies/activity`. A matched comment gets one public reply, one private message with an
optional link, or "Ask first": a message with a button, then the link after the tap. Design:
`docs/design/auto-replies.md`. Meta setup and review: `docs/app-review/meta.md#comment-auto-replies`.

## Sub-features

- Allow replies (`src/server/replies/access.ts`, `subscription.ts`): a targeted reconnect for the account's features
  plus `replies`, then `POST /{ig-id}/subscribed_apps`; the account's state (Replies on, Not confirmed with Try again,
  Replies off, Needs reconnect) is derived on each read (`overview.ts`).
- Rules (`rules.ts`, `src/lib/replies.ts`): create, edit, pause, resume, delete; any number of keyword rules for all posts and for
  each post (no keyword shared by two rules for the same posts), and one Any comment rule for each; one brand per Instagram account (`account_taken`); the editor's test field and preview run the
  same matcher as the server. A rule for one post takes an imported post (needs View posts) or one the brand published
  through `/publish` ("Reply to comments" on it).
- Next post (`next-post.ts`): a waiting rule takes the first post published after it when a comment arrives; needs View
  posts. Deleting a rule keeps the ids of the comments it answered (`reply_answered`), so none is answered twice.
- Webhook (`src/routes/api/webhooks/instagram.ts`, `webhook-route.ts`, `webhook.ts`): GET verification with
  `META_WEBHOOK_VERIFY_TOKEN`, signed POST (`META_APP_SECRET`), comments and Ask first taps (both envelopes).
- Sends (`send.ts`, `workflow.ts`, binding `REPLY`): public reply, private message, Ask first's link, each at most once
  (`none` → `calling` in a never-retried step, recorded in a retried one). Instagram's limits (`limits.ts`) put a
  send in its account's queue, which goes out oldest first (`reply_lane`, `queue-…` instances).
- Recovery and retention (`recover.ts`, Cron Trigger every five minutes): settles stuck calls as `uncertain`,
  restarts lost starts, deletes activity after 30 days; disconnecting deletes the account's activity (`forget.ts`).
- Activity (`activity.ts`, `src/routes/_app/replies.activity.tsx`): filters by account and outcome, pages back.
- Changing a reply (`public-reply.ts`): Reply, Edit and Delete on an Activity row write, replace and delete the public reply on Instagram.
- Watermark (`src/server/replies/watermark.ts`, the builders in `src/lib/replies.ts`): each public reply and
  each private message ends with `this message was sent with glendy.ai` as its
  last line, while the rule's `watermark` is on (the default). `canRemoveReplyWatermark(brandId)` lets a brand turn it
  off when billing is off (self-hosted) or the brand has the auto-reply add-on on an entitled subscription
  ([billing.md](billing.md)); otherwise unticking it in the editor keeps it on and
  offers the add-on (`WatermarkDialog`, `src/components/billing/watermark-addon.tsx`), the save refuses `plan_required`, and every send
  re-checks, so a lost add-on signs the next sends again.
- MCP tools (`src/server/mcp/tools.ts`): `get_auto_replies`, `list_auto_reply_activity`, `list_auto_reply_posts`,
  `get_auto_reply_rule`, `create_auto_reply_rule`, `update_auto_reply_rule`, `set_auto_reply_rule_status`,
  `delete_auto_reply_rule`, `get_public_reply`, `update_public_reply`, `delete_public_reply` over the same operations; listed and callable only for a user with the flag.
- The flag off for a user hides the sidebar entry and `/replies`, removes the permission picker and access switches,
  and refuses "Manage comments" at connect. System work continues while PostHog is configured.

## How to get to it (user POV)

Sign up and finish onboarding, connect Instagram, open "Auto replies" in the sidebar, press Allow replies (or tick
"Manage comments" when connecting), then New rule.

## Driving it with verify:flow (fake Meta)

`npm run verify:flow` starts `scripts/fake-meta.ts` with the app's origin and `META_APP_SECRET`, so the fake signs and
delivers webhooks the way Meta does. Its controls, by POST with query parameters on port 3102:

| Control | Does |
| --- | --- |
| `/__fake/instagram/comment?account=&media=&from=&username=&text=&parent=&field=comment_id` | Posts a comment and delivers its signed webhook; `field=comment_id` names the id as Unified Login does |
| `/__fake/instagram/publish?account=&caption=` | Publishes a post now, as if from the Instagram app, for a rule waiting for the next post; `DELETE` removes them |
| `/__fake/instagram/fail-media?code=4` | Makes the next read of an account's posts fail: 2 (down, the default), 4 (rate limit) or 429 (a bare HTTP 429) |
| `/__fake/instagram/redeliver?comment=` | Delivers that comment's webhook again |
| `/__fake/instagram/tap?comment=&format=changes&mid=other&recipient=none&sender=` | Taps the Ask first button sent for the comment, in `messaging[]` or as a `messaging_postbacks` change, optionally with another message id, no recipient, or another sender |
| `/__fake/instagram/fail?send=public\|private\|link\|delete&failure=&comment=` | Makes the next send of that kind fail: `auth`, `permission`, `rate`, `rate_transient`, `temporary`, `gone` (100/33), `no_user` (100/2534014), `failed`, `lost`, `window`, `window_messenger`, `already_replied`, `already_replied_messenger`, `messages_closed`, `template`. With `comment=`, every send of that kind for the comment fails, until `failure` is empty |
| `/__fake/instagram/limit?send=private&account=&max=750` | Refuses (613) an account's sends of that kind past `max` in a rolling hour |
| `GET /__fake/instagram/refused` | Every send refused for a rate limit, with when |
| `GET /__fake/instagram/sends` | Every reply, private message and link message the fake took |
| `GET /__fake/instagram/replies` | The account's public replies that are up now |
| `POST /__fake/subscribed-apps?fail=1` | Makes the next `subscribed_apps` call fail, for "Not confirmed" and Try again |
| `GET /__fake/subscriptions`, `DELETE /__fake/subscriptions` | Each account's subscribed fields; clear them |
| `GET /__fake/instagram` | A page to post comments and tap buttons by hand |

Look for the `✓` lines under the "Auto replies: …" groups: allow replies, rules, the webhook and public replies,
many rules for all posts (the longest matching keyword answers), the next post with an excluded word and a deleted rule's
comment delivered again, a
private message with a link, Instagram's hourly limit, Ask first, and Reply to comments from a published Instagram post. Every
D1 lookup there is scoped to the run's user, and the run empties `reply_rate` for the fake account first: the fake's
comment ids and its Instagram account repeat across runs.

The last group, "Auto replies: the glendy.ai sign-off, and removing it with the add-on", checks the sends above carry
the sign-off, then restarts the Worker with `BILLING_ENABLED=true` on the same state: unticking the sign-off
keeps it on and opens the "Remove the watermark" offer, an `active` `agent_call_subscription`
row it inserts keeps it locked until the row has the add-on (`auto_reply_addon = 1`), the
public reply, the text message, Ask first's first message and the link after the tap then reach the fake exactly as
written, and once the row is `canceled` the next comment is answered and signed again though D1 still says off. It
restarts without billing before the publish group. Screenshots: `replies-sign-off-free`, `replies-sign-off-paid-off`,
`replies-sign-off-lapsed`.

`npm run verify:mcp-replies` (port 3147) drives the MCP tools on a fresh local Worker with billing on and the flag
decided per user by a local PostHog `/flags` stand-in (`COMMENT_AUTO_REPLY_ENABLED=false` in its `.dev.vars`): the user
without the flag lists none of the tools and gets `Unknown tool` for one, unmetered; the user with it lists and calls
them, gets `plan_required` turning the watermark off on a free brand and on the monthly plan alone, succeeds with the
add-on, and gets `plan_required` again once the subscription ends. Pass ends `PASS: verify-mcp-replies`.

`npm run verify:reply-logs` (port 3151, about a minute) runs the real webhook and `ReplyWorkflow` against the fake Meta
and a local stand-in for PostHog Logs. Each failure must appear once in the Worker's console and once in PostHog, by
event id, with Meta's answer and without the token, comment, message or username. It also checks that nothing is sent
twice and that a hanging PostHog holds nothing up. Add `-- --wait` to wait out the two-minute rate limit backoff and see
the reply go out once. Pass ends `PASS: verify-reply-logs`.

`npm run verify:reply-queue` (port 3152, about a minute) fills all but 12 of an account's 750 messages an hour, posts a
burst of comments and then new ones as the limit opens. It checks at the fake that waiting messages go out oldest first
and before newer ones, once each, past one Instagram refuses for good, while a tapped link and a second account go out
at once. Add `-- --refuse` (two minutes more) for a rate limit in the middle of the backlog, or `-- --burst 800` for a
real burst over the limit, which takes the real hour. Pass ends `PASS: verify-reply-queue`.
`src/server/replies/queue.test.ts` covers the rest on a clock it moves: the rolling hour, the backoff, the 7-day and
24-hour windows, overlapping and lost queue runs.

To check the rollout, set `COMMENT_AUTO_REPLY_ENABLED=false` in `.dev.vars` and configure a test PostHog project in
`.env.local`. Set `comment-auto-reply` to match one test user's `glendy_user_id`. In the local Worker, sign in with that
user and open Auto replies. Sign in with another user and confirm the sidebar has no Auto replies and `/replies` is
unavailable. For a local test without PostHog, leave both PostHog variables blank to disable the feature for every user.

## Driving it against real Meta (manual, needs the human)

Not done yet: it needs the comment configurations, the webhook set up on the Meta app and a public URL for the callback
(the dev tunnel). Follow the go-live checklist in `docs/app-review/meta.md#comment-auto-replies`.

## Gotchas

- The cron sweep doesn't run in `vite dev`; `src/server/replies/recover.test.ts` covers it.
- A test that seeds `reply_rate` must clean it up, and the lane's `reply_lane` row: limits are per Instagram account, and the fake's accounts are the
  same every run.
- Playwright: a `<label>` wrapping a `<textarea>` includes the textarea's text in its name, so match those labels by
  substring, not `exact`.
- TanStack Router writes a numeric-looking search value quoted (`media=%22179…%22`): parse it as JSON.
