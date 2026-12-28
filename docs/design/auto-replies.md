# Auto replies

A person comments a keyword (or anything) on the creator's Instagram post. glendy posts a reply the creator wrote under
the comment, sends that person one private message with an optional link, or both. "Ask first" sends a button first and
the link after the tap. Instagram only.

## Flag

Glendy evaluates the server-only PostHog flag `comment-auto-reply` using the signed-in user's internal ID as
`glendy_user_id` and their verified email as `email`. The Meta App Review account is the only initial match. Set `COMMENT_AUTO_REPLY_ENABLED=true` in
`.dev.vars` to enable replies for all local test users. For a user whose flag is off or unavailable:

- The sidebar has no "Auto replies" entry, and `/replies` is not found for a signed-in user. Signed out, it redirects
  to `/login` like every other app page, because the `_app` guard runs first; nothing is shown either way.
- There is no permission picker at all: every connect card is the one "+ Add …" button it was, asking for viewing and
  posting, and account rows have no access switches (`connectOptions`, `listAccounts`). A start that asks for "Manage comments" is
  `not_found`.
- No comment or message permission is ever requested.

Webhooks, queued sends, and the five-minute sweep continue to service existing connections while PostHog is
configured or the local override is on. Pause a rule or turn off replies on its connection to stop its sends.

## Information architecture

| Path | What |
| --- | --- |
| `/replies` | The brand's Instagram accounts with their replies state, each account's rules, and the Activity tab. |
| `/replies/new` | The rule editor, with a live preview. `?connection=&media=` preselects an account and a post: "Reply to comments" on a published Instagram post in `/publish` links here. |
| `/replies/$ruleId` | The same editor for a saved rule. |
| `/replies/activity` | What each matched comment got. `?account=&outcome=&cursor=` filter it and page through it. |

## Headless-first

Every page reads and writes through operations in `src/server/replies/`, each with a zod input, an explicit actor and
typed error codes. `functions.ts` holds the server function adapters. The webhook route only verifies the request and
hands the parsed delivery to `webhook.ts`.

## Allow replies

Replies need `instagram_manage_comments` and `instagram_manage_messages`. They exist only in the two comment login
configurations (`META_INSTAGRAM_*COMMENTS_CONFIG_ID`, `docs/app-review/meta.md`), so the approved Instagram configuration
never holds them.

- A person gets them by picking "Manage comments" when connecting Instagram, or with **Allow replies** on `/replies` for
  an account already connected. Allow replies is a targeted reconnect that asks for exactly the connection's features
  plus `replies` (`allowReplies` in `src/server/replies/access.ts`); the callback returns to `/replies`. When that
  selection has no configuration, the account offers no Allow replies and points to the Accounts sheet's switches instead.
  Replies Meta still allows but the person switched off in glendy show **Turn on replies**, which turns them on without
  a trip to Meta (`setFeature`, then the subscription confirmation). An account whose replies are off says its rules
  wait until then.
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

## Rules

A rule belongs to a brand and one of its Instagram connections (`reply_rule`). It answers comments on **all posts** or
on **one post** (by its Instagram media id), or waits for the **next post** (below), when a comment **has a keyword** or
for **any comment**, unless it holds one of the rule's **excluded words**, with one of its public replies (picked per
comment, so they don't all look the same).

- All posts, each single post, and the next post take any number of rules, with any number of keywords and public replies. Unique
  indexes allow one Any comment rule for each of them (`all_posts_taken`, `post_taken`, `next_post_taken`). No keyword may
  be in two rules for the same posts, paused ones included (`keyword_taken`, which names it). So a double submit makes
  one rule.
- One rule answers a comment (`selectReplyRule`), of the active ones that match it: a rule for its post before one for
  all posts, then the longest matching keyword (the oldest rule on a tie), then Any comment. The editor says so.
- Keywords are saved normalized (`savedKeywords`): NFKC, lower case, accents off. They match as whole words or
  phrases with Unicode boundaries; an emoji keyword matches wherever its sequence appears (`matchComment`).
- Excluded words (`exclude_keywords`) match like keywords, for either trigger (`matchRule`). A comment holding one is no
  match for that rule, so the next matching rule may answer it. A keyword that the rule's own excluded words rule out
  is refused.
- `status` (`active`, `paused`) is the person's switch only. Whether a rule can run (the flag, the connection being
  active, both reply permissions) is derived at each read and send, so a reconnect resumes it. Resuming needs a
  connection that can answer comments (`replies_off` otherwise).
- The post picker lists the connection's imported Instagram posts, and only through a connection with "View posts",
  like every read of an account's posts. Without it only "All posts" can be picked.
- A post the brand published to the account through `/publish` can always get a rule, from "Reply to comments" on it,
  even before it is imported and without "View posts": its media id comes from our own publish job.
- Deleting a rule deletes its activity (it cascades). The confirm says so. The ids of the comments it answered stay in
  `reply_answered`, so a comment Instagram delivers again is never answered by another rule, and Any comment stays quiet
  for that person on that post.

Operations in `src/server/replies/rules.ts`: `createReplyRule`, `updateReplyRule` (content only: the account and post
stay), `setReplyRuleStatus`, `deleteReplyRule`, `getReplyRule`, `listReplyPosts`. Errors are `ReplyRuleError` codes
from `src/lib/replies.ts`; the editor maps them to copy.

### Next post

A `next_post` rule becomes a `post` rule for the first post published after the rule was made
(`src/server/replies/next-post.ts`). Glendy finds that post when a comment the waiting rule matches arrives, by
reading the account's posts since the rule from Instagram, so it needs "View posts" (`view_off` otherwise). A comment on an
imported post older than the rule skips that read. When Instagram doesn't answer or limits calls, the webhook answers 500 and Meta
delivers the comment again. Saving another next-post rule looks for the post first too, so one whose post is out never
blocks it. A post whose own rules already have one of the keywords, or answer any comment, is passed over: those answer
there, and the waiting rule takes the first post after the rule that has room.

### Compared with ManyChat

Checked 2026-12-21 against ManyChat's help center and community answers, not in a ManyChat account.

| | ManyChat | Glendy |
| --- | --- | --- |
| Several keyword rules on one post | Yes | Yes |
| Posts | One, all, next | The same |
| Words | Include, exclude, any comment | The same |
| One post against all posts | One post wins (documented for Facebook; a moderator says the oldest wins for the same Instagram keyword) | One post wins |
| One comment with two keywords | One answer | One answer, the longest keyword's |
| Same person, another keyword, same post | Not answered | Answered (Thomas, 2026-12-21) |

### The editor

`/replies/new` and `/replies/$ruleId`: the account, the posts (All posts, One post with the post grid, or Next post), the trigger
with its keywords and excluded words, a "Try a comment" field that runs the same `matchRule` the server uses, and the replies. A preview
on the right shows a comment and the reply under it, and "No reply" when the test comment doesn't match.

## Webhook

`/api/webhooks/instagram` (`src/routes/api/webhooks/instagram.ts`, adapter `src/server/replies/webhook-route.ts`):

- **GET** answers Meta's subscription check: it echoes `hub.challenge` only when `hub.mode=subscribe` and
  `hub.verify_token` equals the secret `META_WEBHOOK_VERIFY_TOKEN` (compared in constant time). Otherwise 403.
- **POST** reads the raw body once, at most 1 MiB (413 beyond, whatever `content-length` says), and checks
  `x-hub-signature-256` (HMAC-SHA256 with `META_APP_SECRET`, `crypto.subtle.verify`) before parsing: 401 when it is
  missing or wrong, 400 when the body isn't a delivery. Without PostHog configuration or the local override, it checks
  the signature, then answers 200 and ignores the delivery.
- Unified Login puts the Instagram professional account's id in `entry.id`, which is
  `social_account.platform_account_id`.
- The comment's own id comes as `value.id` (Instagram Login) or `value.comment_id` (Meta's Unified Login examples).
  The parser takes either, `id` first when both come, and everything after it (deduplication, the loop check, the
  private reply's `recipient.comment_id`) uses that one id. Which one Unified Login really sends is still to confirm
  with a live delivery from the dev tunnel.
- Loops are dropped before matching: the account's own comments (`from.id == entry.id`), every reply (`parent_id`,
  which includes our public replies), and any comment id we created (`reply_comment_id`). Plain messages and every
  other field are ignored and never stored.
- The match reads the account's active rules on its connections that can answer comments (active, both reply
  permissions), oldest first, and picks one rule with `selectReplyRule`. One brand answers an account: a second brand that connects
  the same account can't turn a rule on while another brand has an active one (`account_taken`). Should two get through
  at the same moment, the oldest connection answers, so a person never gets two answers.
- A match inserts a `reply_event` (unique on the connection and comment, and on the connection, post, commenter and rule), so
  a replayed delivery or a person's second comment on a post for the same rule inserts nothing. Another keyword's rule
  does answer them. An Any comment rule only answers a person nothing answered on that post yet, so "thanks!" after a
  link gets nothing. One comment gets one rule's answer, even with two keywords in it: Instagram allows one private
  message per comment. Then it starts the `REPLY` Workflow with the event id as the instance id. It answers 500 only when D1 fails, so Meta delivers again.
- Comment text (at most 300 characters) and usernames are stored for the activity list, never logged, and pruned at
  30 days.

## Sending

`ReplyWorkflow` (`src/server/replies/workflow.ts`, binding `REPLY`) runs `sendPublicReply` in a step that is never
retried, and records what it returned in a second step that is (`recordPublicReply`, idempotent: it only writes on the
event it claimed). So a D1 error after Instagram answered can't turn a reply that posted into `uncertain`; a row left in
`calling` is settled by the recovery sweep.

1. The event must still be answerable: the flag on, the rule active, the connection able to answer comments, the
   comment under 30 days old. Otherwise it ends `failed` with `access_ended`.
2. A conditional update moves `reply_state` from `none` to `calling`; a second run finds nothing to claim.
3. `POST /{comment-id}/replies` with one of the rule's replies, picked from SHA-256 of the comment id (the same one on
   every try), with the connection's own token.
4. Success is `sent` with the reply's comment id. An answer from Instagram is `failed`: `reconnect` for 190, or 10 (the
   grant lost a permission), which also marks the connection for reconnecting, pinned to the token it used; then
   `failed` (200 included: it can be a restriction on one comment with a working grant). No answer, or one it couldn't
   read, is `uncertain`: it may have posted, so it is never sent again. Instagram's rate limit is a wait, not a failure
   (Limits).

## Private message

A rule can also send one private message to the comment's author (`dm_text`, at most 900 characters with the link),
with an optional `https:` link (`link_url`) on its own line after the text. A rule can be message-only: then the event's
`reply_state` is `skipped` and only the message goes out. At least one public reply or a message is required
(`replyContentProblems`, shared by the editor and the zod schema).

- After the public reply, the Workflow runs `sendPrivateReply` once and records it in a retried step, as for the
  public reply: `dm_state` moves `none` to `calling`, then `POST /{ig-id}/messages` with
  `recipient={"comment_id": …}` and `message={"text": …}` (Graph takes them as JSON form fields).
- It stores `dm_message_id` and `dm_recipient_id`, the id Instagram gives the person in the message thread, which
  need not equal the comment's `from.id`.
- Instagram allows one private reply per comment, within 7 days of it. Its refusals are told apart by code and words
  (`messageFailure`): `window_closed` (100/2534022, or 10/2018278 from the Messenger Platform), `already_replied` (another app answered first; 10900 too),
  `messages_closed` (10 with "allow access to messages": the account's setting, which never marks the token dead).
  A plain 10 or 190 is `reconnect`.
- Not proven live: glendy uses Unified Login, so the call goes to `graph.facebook.com/{ig-id}/messages` with the system
  user token. An earlier app proved the same body on Instagram Login (`graph.instagram.com`).

## Ask first

A rule's private message can ask first (`dm_mode` `button`) instead of sending the link right away. Instagram allows one
private reply before the person answers, so the link comes in a second message once they tap a button.

- The rule holds the first message (`dm_text`, at most 640 characters) and its button (`dm_button_label`, at most 20),
  the link (`link_url`), the message that brings it (`link_dm_text`, at most 640, and at most 900 with the link) and that
  message's button (`link_button_label`). The editor previews both messages.
- The private reply is Graph's button template with one `postback` button. Its payload is
  `gl:reply:{event id}:{HMAC-SHA256}` (`src/server/replies/postback.ts`), signed with `BETTER_AUTH_SECRET` over the
  event and the Instagram account, so a tap can only name an event of the account it reached. Once it is sent the
  event's `link_state` is `none`: waiting for the tap.
- If Instagram refuses the button (code 100 about the template), the one private reply is still unused, so the same step
  sends the link message with the link as text instead: `link_state` `skipped`, `link_failure_code` `sent_as_text`.
- The tap arrives on the webhook in `entry[].messaging[]` or as a `messaging_postbacks` change (`queueTaps` in
  `webhook.ts`, both parsed). It claims the event once (`tapped_at`, `postback_sender_id`) when the payload verifies,
  the event is under 30 days old and has no tap yet, the rule is still active and Ask first, the connection can answer,
  and the tap is the sent message's: `link_state = 'none' AND dm_state = 'sent' AND dm_message_id IS NOT NULL AND
  (dm_message_id = mid OR (recipient.id = entry.id AND dm_recipient_id = sender.id))`. The second branch is
  Instagram can report the tap with another message id. A tap older than 24 hours is ignored.
- A tap that arrives while the button message is still being recorded (`dm_state` `calling`) answers 500, so Meta
  delivers it again. Ids and payloads are never logged.
- The claim starts `REPLY` with instance id `{event}-link`, which sends the link message to `postback_sender_id` with a
  `web_url` button, at most once like every send, within 24 hours of the tap (`window_closed` after). It has a
  limit of its own, so waiting first messages never delay it (Limits).
- Not proven live: the button template on a private reply, the postback's `mid` and `recipient` on Unified Login, and
  the refusal's code and words. The flow was proven on Instagram Login only.

## Watermark

Every brand gets unlimited auto replies, signed with glendy.ai. A brand with the $20/month auto-reply add-on, a second
item on its monthly plan's subscription, can turn the signature off per rule (`reply_rule.watermark`, on by default).

- Placement: the sign-off is always the last line of what glendy sends. A public reply ends with
  `\n\nthis message was sent with glendy.ai`, and so does every private message: the text DM after its link line, Ask first's first message, the link
  message after the tap, and the link sent as text when Instagram refuses the button. Button labels stay as written.
- Who may turn it off: `canRemoveReplyWatermark(brandId)` in `src/server/replies/watermark.ts`. True while billing is
  off (self-hosted, `billingEnabled()` false), otherwise only when `isAutoReplyAddonEntitled(brandId)` finds the add-on on
  a subscription that passes `isCallPlanEntitled` (active or trialing, within 48 hours of the period end). A past due,
  canceled or lapsed subscription doesn't pass, so its replies are signed. The editor, saving a rule (`plan_required`
  otherwise) and every send ask it. The locked editor links to the add-on on `/billing#auto-replies`.
- Send time decides: each send signs when the rule's watermark is on or the brand may not remove it, asked before the
  send is claimed. A lapsed add-on signs again at the next send and never stops auto replies. Text is built from the rule
  at call time, never stored, and the `none` to `calling` claim keeps it to one sign-off per message.
- Room: while the watermark is on, the editor and `replyContentProblems` keep room for it. Each public reply is at most
  262 characters, the text DM with its link fits in 862 characters (and 1,000 bytes with the sign-off), and each Ask
  first text is at most 602.
- Trim: a rule saved before its watermark came back can be too long. Private messages then cut only the text, ending
  it with `…`; the link and sign-off are never cut, and if even they can't fit the message goes out unsigned. Public
  replies are not cut: Instagram allows 2,200 characters, so a 300-character reply goes out at 338. The watermark never
  fails a send.

## Limits

Glendy sets no limit of its own. It follows
[Meta's](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/) (checked 2026-12-22), per Instagram
account and per kind of send, each a **lane** of its own (`LANES` in `src/server/replies/limits.ts`):

| Lane | Counted before each call | Where the number comes from |
| --- | --- | --- |
| Private message (`private`) | 750 in any rolling hour | "Private Replies API", comments on posts and reels: 750 calls per hour |
| Ask first's link (`link`) | 100 in any rolling second | "Send API", text, links and stickers. Meta says 100 in one section and 300 in another; Glendy takes the lower one |
| Public reply (`public`) | Nothing | Meta gives no number for them. The nearest is 4,800 calls times the account's impressions in 24 hours, for everything but messaging, and Glendy can't see that count. Its refusals say when |

- Meta doesn't say whether its hour is rolling or a clock hour. `takeReplySlot` counts in one-minute windows in
  `reply_rate`, and a window counts until an hour after it ends, so at most 750 are booked in any 60 minutes, which holds
  either way. One statement decides and counts, so concurrent sends can't pass it. A send that then fails still counts.
  The link sent as text after a refused button is a second call, and is counted too.
- Instagram's own rate limit (4, 17, 32, 613 and the others in `ERROR_KINDS`, or HTTP 429) is a refusal, so nothing went
  out. It closes the whole lane for 2, 4, 8, then 15 minutes at a time (`reply_lane.retry_at`), because Meta counts calls
  made meanwhile. Then one send tries first, and the rest follow once it is through. There is no last try: a send waits
  as long as its window lasts.

### The queue

A send without a slot, or refused for the rate limit, stays `none` with `waiting_limit` or `waiting_provider_limit`. Those
rows are the queue; there is no other list.

- **Order.** Oldest first per lane: by the comment's time, or the tap's for a link. While anything waits, a new comment
  joins the back. Close to the limit a new comment also leaves room for older ones still on their way.
- **Who sends it.** One `REPLY` instance per lane, `queue-{reply|dm|link}-{ig id}-{when the lane opens}`. It sleeps until
  then and sends one at a time. When a limit closes the lane again it starts the next run and ends. The id is the time,
  so a thousand waiting sends start one run. After 80 sends a run hands over to a new one, because D1 takes 1,000 queries
  from one Worker invocation. With nothing waiting, each comment's own instance sends at once.
- **Apart.** Lanes never wait for each other: not two accounts, nor a link behind first messages, nor a private message
  behind a public reply.
- **A bad one at the front.** A failed or `uncertain` send leaves the queue. Instagram's answer doesn't say whether it
  refuses the account or only that send. So from the third refusal in a row, the send that was refused steps aside if
  others wait behind it, until ten minutes after the lane opens (`reply_wait_until`, `dm_wait_until` and
  `link_wait_until` on `reply_event`), and the next one tries. It rejoins the line
  at the time it comes back, not in its old place, or a few that Instagram always refuses would hold up all the others.
  So after a refusal of the whole account the order is oldest first, except for the few sends that were tried meanwhile
  (about four an hour): they go after what was waiting. A send whose attempt breaks before the call steps aside for ten minutes too.
- **The end.** Only a send's window ends its wait: 30 days for a public reply (`rate_limited`), 7 days after the comment
  for a private message and 24 hours after the tap for a link (`window_closed`). The rule, the connection and the window
  are checked again when its turn comes.

## Failures and logs

`sendFailure` and `messageFailure` in `src/server/replies/send.ts` give every failure a class. Only `transient` is
retried, because only there does Meta's answer show that nothing was posted.

| Class | Meta's answer | Then |
| --- | --- | --- |
| `transient` | A rate limit: 4, 17, 32, 613, the other limits in `ERROR_KINDS` (`meta.ts`), or a bare HTTP 429 | Waits and tries again (Limits) |
| `permission` | 190, 10, 200, the account not allowing access to messages, or `access_ended` (the rule or the connection stopped first) | `failed`; 190 and a plain 10 also mark the connection for reconnecting |
| `permanent` | 100 (except 100/33), the messaging window, already replied | `failed` |
| `unknown` | 100/33 (missing, not permitted and not supported look the same), and any code not listed here | `failed` |
| `unknown` | A timeout, a 5xx, `is_transient` without a rate limit code or a 429, or an answer glendy can't read | `uncertain`: it may have posted |

Each send writes one entry through `log` in `src/server/log.ts` when it goes out, fails, is uncertain, starts to wait or
is refused by a limit. So do a refused button, a step that broke, and what the recovery sweep settles, restarts or gives up on.
The entry goes to Cloudflare Workers Logs and, when PostHog is configured, to PostHog Logs. To follow one comment, take
its event id from the activity list and filter on `reply_event_id`:

- Cloudflare: Workers & Pages, `glendy`, Observability, filter `reply_event_id` equals the id.
- PostHog: Logs, filter the attribute `reply_event_id` equals the id.

The fields of a send are `rule_id`, `connection_id`, `channel` (`public_reply`, `private_message`, `link_message`),
`queued` (sent by the queue), `waited_ms` (since the comment, or the tap for a link), `duration_ms` (Instagram's answer),
`attempt` (1, or for a send in line after a rate limit, one more than the lane's refusals in a row), `outcome`, `failure_code`,
`failure_class` and `retry_at`. A refusal by a limit also has `refusals` (in a row) and `steps_aside`. Meta's answer is in `platform_http_status`, `platform_error_code`,
`platform_error_subcode`, `platform_error_type`, `platform_error_message`, `platform_trace_id` and
`platform_is_transient`. Without an answer, `platform_network_error` says why.

Entries hold ids, codes and states. `platformError` takes tokens and links out of Meta's message, and withholds the whole
message when it repeats the comment, the username or one of the rule's texts. Logging never throws and never holds up a send: PostHog gets one try of two seconds in `waitUntil`.

Three more entries show the queue as a whole:

| Entry | When | Fields |
| --- | --- | --- |
| `Auto-reply line` | Every five minutes, for each line with someone in it | `channel`, `account_id`, `waiting`, `oldest_waited_ms`, `refusals`, `opens_at`, `stuck` |
| `Auto-reply queue run ended` | Each queue run | `channel`, `account_id`, `opened_at`, `outcome` (`drained`, `limited` or `run_full`), and how many sends were `sent`, `failed`, `uncertain`, `skipped`, `waiting` or `broken` |
| `Meta API usage` | Each Graph call that writes, and each call a rate limit refuses, when Meta sends its usage headers | `operation` (ids masked), `http_status`, `rate_limited`, `duration_ms`, `app_*` from `X-App-Usage`, and `{type}_*` from `X-Business-Use-Case-Usage`. Usage is in percent of the allowance |

### Alerts

What needs a person goes to PostHog Error Tracking, where an alert can send it on. Each kind is its own issue:

| Issue | Means |
| --- | --- |
| `AutoReplyLineStuck` | Someone has waited 12 hours, half of the link's window. It's an alert, not a limit: the line goes on |
| `AutoReplyExpiredInLine` | A send's window closed before its turn came, so the person never got it |
| `AutoReplyLostMidCall` | The sweep found a send whose Workflow was lost during the call: it may have gone out |
| `AutoReplyGivenUp` | Every restart of a send ended without sending |
| Any other error | A step, a start or a restart broke. The `reply_event_id` or `step` property says where |

A refusal by Instagram, a rate limit and a lost permission are only logged: they are the platform's answer, not a fault.

## Recovery

A Cron Trigger runs `recoverReplies` (`src/server/replies/recover.ts`) every five minutes:

1. Retention first (below). With the flag off the sweep stops before it, and runs no query at all.
2. A send still `calling` after five minutes lost its Workflow mid-call: it may have posted, so it becomes `uncertain`.
   A late answer from that same Workflow still settles it.
3. A send still `none` two minutes after its last change, and not in line, lost its Workflow start: the sweep starts it
   again under the next instance id (`{event}`, then `{event}-r1` to `-r3`), unless one is still running. After three restarts it ends
   `failed` with `recovery_exhausted`. 50 events per run, oldest first. An event whose other send is still `calling`
   is left alone until step 2 settles it. Ask first's link restarts the same way once tapped, under `{event}-link`;
   an untapped link is waiting for the person, not lost.
4. A lane that has been open for two minutes with sends in line and no queue run gets one. A send in line is never given
   up on, only its window ends it.

A Workflow that waited out Instagram's rate limit after the sweep called its send `uncertain` still puts it back to
waiting: Instagram refused, so nothing went out.

## Retention

- `reply_event` rows, with the comment text and username, are deleted 30 days after the comment, by the sweep.
- Disconnecting an account deletes its activity and pauses its rules (`forgetConnectionReplies`, also on a retried
  disconnect). A paused rule frees the account for another brand. A comment queued during the disconnect is deleted by
  the next sweep.
- Deleting a rule deletes its activity. `reply_answered` keeps only the ids of the comments it answered (comment, post,
  commenter), until 30 days after the comment or the account's disconnect.
- `reply_rate` windows go two hours after they start. `reply_lane` keeps one row per account and kind of send that ever
  hit a limit.

## Activity

`/replies/activity` lists the brand's matched comments of the last 30 days, newest first, with what each one got
(`listReplyActivity` in `src/server/replies/activity.ts`, filters by account and outcome):

| State | Shows |
| --- | --- |
| `sent` | Replied, or Message sent |
| `none`, `calling` | Reply sending…, or Message sending… |
| `none` with a waiting code | Reply waiting, Message waiting or Link waiting, and the earliest time it goes out: when its lane opens. No time once the queue is sending |
| `failed` | Not sent, and why: Instagram access ended, too many for now, the rule or account stopped first, the 7-day window passed, another app answered in private, the account doesn't allow access to messages, or Instagram refused it |
| `uncertain` | Not confirmed: check on Instagram |
| Reply `skipped` with `deleted` | Reply deleted: the creator deleted it here |
| Any other `skipped`, or no message | Nothing shown for that send |
| Link `none`, not tapped | Waiting for a tap |
| Link `skipped` with `sent_as_text` | Link sent as text, and why |

Each row shows the public reply, the message and Ask first's link separately. The filters are the account (with more
than one) and the outcome: sent, sending or waiting, not sent, not confirmed, or link sent as text. An outcome matches
when any of the sends reached it; a link waiting for its tap is not "sending or waiting". "Older" pages back 50 at a
time.

### Changing a reply

The creator can answer a comment by hand, edit the reply under it, or delete that reply, from its row in Activity
(`src/server/replies/public-reply.ts`). An agent does the same with `get_public_reply`, `update_public_reply` and
`delete_public_reply`.

- **Edit posts a new reply, then deletes the old one.** Instagram's API can't change a comment's text. In this order a
  refused post leaves the old reply up. If only the delete is refused, both are up and the error says so
  (`old_reply_left`).
- **The text is read from Instagram** (`GET /{comment-id}?fields=text`) when the creator opens the editor. glendy
  doesn't store what it posted. The watermark is left out of the editor and added again on posting.
- **One change at a time.** Each write moves the event to `calling`, as a send does, or answers `busy`. A refusal puts
  the event back as it was. While Instagram's rate limit holds the account's public replies, a write answers
  `rate_limited` without calling.
- **A post without a clear answer is `uncertain`.** The new reply may be up, and glendy has no id for it. Delete then
  removes the reply glendy knows and the event stays `uncertain`, so the creator still checks Instagram. A delete without
  a clear answer leaves the event as it was, because trying again is safe.
- **A reply deleted in the Instagram app** counts as deleted: Edit opens an empty form, and Delete succeeds. Meta gives
  one answer (code 100, subcode 33) for a comment that is gone and one the token can't reach, so glendy also checks that
  the comment above it can still be read.
- **Only a dead token (190) disconnects the account** on a read or a delete. Code 10 there is a refusal of that call.
- **A deleted reply stays deleted.** The event ends `skipped` with `deleted`, so no rule answers that comment again. The
  creator still can.
- The row must be under 30 days old, and the account must still allow replies.
