---
paths:
  - 'src/server/replies/**'
  - 'src/routes/_app/replies*'
  - 'src/routes/api/webhooks/instagram.ts'
  - 'src/components/replies.tsx'
  - 'src/components/reply-rules.tsx'
  - 'src/lib/replies.ts'
  - 'src/lib/feature-flags.ts'
run:
  - npm run verify:flow -- --features replies
---

# Comment auto-replies

Behind the server-side PostHog flag `comment-auto-reply`. The end-to-end harness enables it with
`COMMENT_AUTO_REPLY_ENABLED=true` in `.dev.vars`. On `/replies` a creator
allows replies on an Instagram account, writes rules (all posts or one post, keywords or any comment), and sees what
each matched comment got on `/replies/activity`. A matched comment gets one public reply, one private message with an
optional link, or "Ask first": a message with a button, then the link after the tap. Design:
`docs/design/auto-replies.md`. Meta setup and review: `docs/app-review/meta.md#comment-auto-replies`.

## Sub-features

- Allow replies (`src/server/replies/access.ts`, `subscription.ts`): a targeted reconnect for the account's features
  plus `replies`, then `POST /{ig-id}/subscribed_apps`; the account's state (Replies on, Not confirmed with Try again,
  Replies off, Needs reconnect) is derived on each read (`overview.ts`).
- Rules (`rules.ts`, `src/lib/replies.ts`): create, edit, pause, resume, delete; one all-posts rule and up to 50 post
  rules per connection; one brand per Instagram account (`account_taken`); the editor's test field and preview run the
  same matcher as the server. A rule for one post takes an imported post (needs View posts) or one the brand published
  through `/publish` ("Reply to comments" on it).
- Webhook (`src/routes/api/webhooks/instagram.ts`, `webhook-route.ts`, `webhook.ts`): GET verification with
  `META_WEBHOOK_VERIFY_TOKEN`, signed POST (`META_APP_SECRET`), comments and Ask first taps (both envelopes).
- Sends (`send.ts`, `workflow.ts`, binding `REPLY`): public reply, private message, Ask first's link, each at most once
  (`none` → `calling` in a never-retried step, recorded in a retried one); hourly caps (`limits.ts`) and Instagram's
  rate limit make a send wait (`wait_until`).
- Recovery and retention (`recover.ts`, Cron Trigger every five minutes): settles stuck calls as `uncertain`,
  restarts lost starts, deletes activity after 30 days; disconnecting deletes the account's activity (`forget.ts`).
- Activity (`activity.ts`, `src/routes/_app/replies.activity.tsx`): filters by account and outcome, pages back.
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
| `/__fake/instagram/redeliver?comment=` | Delivers that comment's webhook again |
| `/__fake/instagram/tap?comment=&format=changes&mid=other&recipient=none&sender=` | Taps the Ask first button sent for the comment, in `messaging[]` or as a `messaging_postbacks` change, optionally with another message id, no recipient, or another sender |
| `/__fake/instagram/fail?send=public\|private\|link&failure=` | Makes the next send of that kind fail: `auth`, `permission`, `rate`, `failed`, `lost`, `window`, `window_messenger`, `already_replied`, `already_replied_messenger`, `messages_closed`, `template` |
| `GET /__fake/instagram/sends` | Every reply, private message and link message the fake took |
| `POST /__fake/subscribed-apps?fail=1` | Makes the next `subscribed_apps` call fail, for "Not confirmed" and Try again |
| `GET /__fake/subscriptions`, `DELETE /__fake/subscriptions` | Each account's subscribed fields; clear them |
| `GET /__fake/instagram` | A page to post comments and tap buttons by hand |

Look for the `✓` lines under the "Auto replies: …" groups: allow replies, rules, the webhook and public replies, a
private message with a link, the hourly cap, Ask first, and Reply to comments from a published Instagram post. Every
D1 lookup there is scoped to the run's user, and the run empties `reply_rate` for the fake account first: the fake's
comment ids and its Instagram account repeat across runs.

To check the rollout, set `COMMENT_AUTO_REPLY_ENABLED=false` in `.dev.vars` and configure a test PostHog project in
`.env.local`. Set `comment-auto-reply` to match one test user's `glendy_user_id`. In the local Worker, sign in with that
user and open Auto replies. Sign in with another user and confirm the sidebar has no Auto replies and `/replies` is
unavailable. For a local test without PostHog, leave both PostHog variables blank to disable the feature for every user.

## Driving it against real Meta (manual, needs the human)

Not done yet: it needs the comment configurations, the webhook set up on the Meta app and a public URL for the callback
(the dev tunnel). Follow the go-live checklist in `docs/app-review/meta.md#comment-auto-replies`.

## Gotchas

- The cron sweep doesn't run in `vite dev`; `src/server/replies/recover.test.ts` covers it.
- A test that seeds `reply_rate` must clean it up: the caps are per Instagram account, and the fake's accounts are the
  same every run.
- Playwright: a `<label>` wrapping a `<textarea>` includes the textarea's text in its name, so match those labels by
  substring, not `exact`.
- TanStack Router writes a numeric-looking search value quoted (`media=%22179…%22`): parse it as JSON.
