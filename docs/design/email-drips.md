# Email drips

How Glendy could send onboarding emails to new users, and how code could help with personal outreach to power users.
Today both live outside this repository, in a bot.

**Status: proposal, 2026-12-29.** Nothing here is built. Section 11 lists what Thomas has to decide first.

## Recommendation

1. **Engine.** Keep each user's place in D1 and advance it from the five-minute cron that already runs. No Queue, Workflow
   or Durable Object.
2. **Provider.** Send drips through Resend, as an optional integration. Cloudflare Email Service allows transactional email
   only, and the sign-in codes depend on it (section 6).
3. **Campaigns in code, state in D1.** Steps and copy are TypeScript. D1 holds who is enrolled, what was sent, and who must
   never be mailed.
4. **Opt-in first.** Add an unticked checkbox to onboarding. No user has given the explicit consent that Resend requires in a
   form we can prove.
5. **Power users.** Code ranks them, gathers facts, and enforces exclusions and the 30-day cooldown. The bot drafts. Thomas
   approves, and sends from his own mailbox. The app never sends these emails.

## What exists today

| Area | What the code does |
| --- | --- |
| Sending | `src/server/email.ts` has `sendOtpEmail` and `sendCallLimitEmail`. Both call `env.EMAIL.send` (the `send_email` binding in `wrangler.jsonc`) from the `EMAIL_FROM` secret, with English text and HTML written by hand. |
| Sign-up | Every sign-up ends in `databaseHooks.user.create.after` in `src/server/auth.ts`. The user has `created_at`, `email` and `email_verified`. |
| Onboarding | The steps are You, Brand, Connect, Agent (`src/lib/access.ts`). `finishOnboarding` in `src/server/profile.ts` refuses a user without a verified agent, so **a user who never connects an agent never gets into the app**. |
| Consent | `profile.product_updates` exists, and nothing reads it. `saveProfile` sets it to true without asking. |
| Unsubscribe | None. There is no preferences page, unsubscribe link or suppression list, though `src/routes/privacy.tsx` says that users can opt out at any time. |
| Language | Only a cookie (`src/server/locale.ts`). D1 stores no language and no time zone. |
| Schedules | Three cron triggers in `src/server/cron.ts`. Ten Workflows. Two Durable Objects. No Queues. |
| Sweeps | `dispatchDuePosts` in `src/server/publish/schedule.ts` claims due posts with a conditional `UPDATE`, and recovers from a crash. `src/server/replies/recover.ts` marks a send with an unknown result `uncertain` and never resends it. Drips can copy both. |
| Usage | `agent_call_weekly_usage` counts successful metered MCP calls per brand and week, from Monday 00:00 UTC. It is written only while billing is on. D1 has no daily count. |
| Analytics | `captureUserEvent` in `src/server/posthog.ts` sends typed events. `flagEnabledForUser` in `src/server/feature-flags.ts` reads PostHog flags, and any failure means off. MCP calls reach PostHog as `$mcp_tool_call`. |
| Words | English keys in `src/i18n/locales/en`. `loadI18n` in `src/i18n/translate.ts` works without a request, so a cron job can use it. |

### Product facts the emails can rely on

Confirmed in code:

- Creators make carousels through their own AI agent over MCP. The built-in agent is gone (#332).
- The free plan has 100 MCP calls per user and week. The paid plan costs $20 a month per brand for 100,000 calls. Emails must
  read these from `src/lib/billing.ts`, because an older changelog entry shows a different number.
- Styles, starter styles, Uploads, image export, the calendar and scheduled posts are live.
- Instagram needs a Creator or Business account.

Do not promise these:

- **Link in bio.** The repository has no trace of it.
- **Auto-replies.** They work on Instagram, behind the flag `comment-auto-reply`, which is on for a few named accounts only.
- **YouTube.** It is view only: videos and analytics, no posting. It has its own flag.
- **Public TikTok posts.** `TIKTOK_DIRECT_POST_AUDITED` is `"false"` in `wrangler.jsonc`, and until the audit passes TikTok
  allows posts to private accounts only. Production's value cannot be read from the code.
- **Video projects.** They are behind a flag.

## 1. Data model

A campaign is a list of steps in `src/server/drips/campaigns.ts`. A database table for steps would need an editor, and
every change would lose code review.

```ts
type Step = {
  key: string // Permanent: it is stored in email_send. Never reuse one.
  minDays?: number // Not before this many days after enrollment.
  when: (facts: OnboardingFacts) => boolean
  subject: PlainKey
  body: readonly PlainKey[]
  cta: { label: PlainKey; path: string }
}
```

Three new tables hold the drips. `outreach_contact` is for section 8. `profile` gets two nullable columns, which SQLite can
add without a rebuild.

```sql
ALTER TABLE profile ADD COLUMN email_opt_in_at INTEGER; -- When the user ticked the box. Null: never asked, or said no.
ALTER TABLE profile ADD COLUMN locale TEXT; -- Saved with onboarding, and when a signed-in user changes language.

CREATE TABLE email_enrollment_status (code TEXT PRIMARY KEY NOT NULL);
INSERT INTO email_enrollment_status VALUES ('active'), ('completed'), ('stopped');
CREATE TABLE email_send_status (code TEXT PRIMARY KEY NOT NULL);
INSERT INTO email_send_status VALUES ('sending'), ('sent'), ('failed'), ('uncertain'), ('dry_run');
CREATE TABLE email_suppression_reason (code TEXT PRIMARY KEY NOT NULL);
INSERT INTO email_suppression_reason VALUES ('unsubscribed'), ('bounced'), ('complained'), ('manual');

-- Where one user is in one campaign.
CREATE TABLE email_enrollment (
  campaign TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' REFERENCES email_enrollment_status(code),
  enrolled_at INTEGER NOT NULL,
  next_at INTEGER NOT NULL,
  PRIMARY KEY (campaign, user_id)
);
CREATE INDEX email_enrollment_due_idx ON email_enrollment (status, next_at);

-- The log, and the lock: one row per user and step, so a step goes out at most once.
CREATE TABLE email_send (
  id TEXT PRIMARY KEY NOT NULL, -- Random UUID: the provider's idempotency key, and the token in the unsubscribe link.
  campaign TEXT NOT NULL,
  step TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  status TEXT NOT NULL REFERENCES email_send_status(code),
  provider_id TEXT,
  error_code TEXT,
  claimed_at INTEGER NOT NULL,
  sent_at INTEGER,
  UNIQUE (user_id, campaign, step)
);
CREATE INDEX email_send_status_idx ON email_send (status, claimed_at);

-- Addresses that get no drips. No user key, so the choice outlives a deleted account.
CREATE TABLE email_suppression (
  email TEXT PRIMARY KEY NOT NULL, -- Lowercase.
  reason TEXT NOT NULL REFERENCES email_suppression_reason(code),
  created_at INTEGER NOT NULL
);

-- Personal emails that Thomas sent outside the app, for the 30-day cooldown.
CREATE TABLE outreach_contact (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  contacted_at INTEGER NOT NULL
);
CREATE INDEX outreach_contact_user_idx ON outreach_contact (user_id, contacted_at);
```

A user may get drips when `email_opt_in_at` is set, `email_verified` is true, and the address is not suppressed. The code
checks all three again right before each send. `product_updates` gives no consent, so the new column replaces it.

## 2. Triggers

**Enrollment is part of the sweep.** The sign-up path stays as it is, so an email problem cannot break a sign-up. The
statement can run any number of times.

```sql
INSERT INTO email_enrollment (campaign, user_id, enrolled_at, next_at)
SELECT 'onboarding', p.user_id, :now, :now + 3600000
FROM profile p JOIN user u ON u.id = p.user_id
WHERE p.email_opt_in_at IS NOT NULL AND u.email_verified = 1 AND u.created_at >= :starts_at
  AND NOT EXISTS (SELECT 1 FROM email_suppression s WHERE s.email = lower(u.email))
ON CONFLICT DO NOTHING;
```

`starts_at` is a constant in the campaign. Users from before that date are never enrolled.

**Behavior decides the next email.** Once a day per user, the sweep sends the first step, in list order, that has no
`email_send` row and whose `when` is true. A skipped step leaves no empty day. If no step applies, the
sweep looks again a day later. A step skipped today can still go out later,
for example after the user connects an agent. The enrollment is `completed` when every step is sent or after 14 days.

`when` is a pure function of facts that one query loads:

| Fact | Source |
| --- | --- |
| Agent connected | `mcp_oauth_grant` with `verified_at` set and `revoked_at` null, as `hasVerifiedAgent` in `src/server/mcp/oauth.ts` checks |
| Carousel designed | `carousel_revision` with `revision = 2`, the rule in `src/server/open-metrics.ts` |
| Account connected | `social_connection` with `status = 'active'` on one of the user's brands |
| Uploads used | `brand_asset` with `status = 'ready'` |
| Own style | `carousel_style` with `starter_slug` null |
| Post made | any `publish_post` |

## 3. Scheduling engine

| | (a) Cron and D1 sweep | (b) Queues, delayed messages | (c) Workflows, `sleep` | (d) Durable Object alarms |
| --- | --- | --- | --- | --- |
| Fits a one-day wait | Yes, `next_at` | Barely. The [longest delay is 24 hours](https://developers.cloudflare.com/queues/platform/limits/), so each message must queue the next. | Yes, [up to 5 years per sleep](https://developers.cloudflare.com/workflows/reference/limits/) | Yes, [one alarm per object](https://developers.cloudflare.com/durable-objects/api/alarms/) |
| Reliability | A missed run is caught by the next one | At least once. A lost chain needs a sweep to find it. | Durable steps | At least once |
| Retries | The next sweep, every five minutes | Built in, up to 100 | Built in, per step | Built in, 6 with backoff |
| No double sends | Unique row in D1 | Needs the same row | Needs the same row, because a step can rerun | Needs the same row |
| Seeing who is where | One SQL query | Messages cannot be queried | Per instance. Finished ones are kept 30 days at most. | One object at a time |
| Changing copy or order | Applies to everyone on the next sweep | Applies on the next message | Running instances replay old steps, so a changed order needs versions | Applies on the next alarm |
| Unsubscribe or pause | One `UPDATE` | Check on delivery | Stop each instance | Clear each alarm |
| New to this repository | Nothing | A product, a binding and a handler | An eleventh Workflow | A third class |

**Use (a).** Every option needs the D1 row to prevent double sends. Once that row exists, `next_at` in D1 is the whole
schedule. The cost is precision: an email can be five minutes late, which does not matter here.

Workflows are the runner-up. They fit a flow with many waits on outside events, which this is not.

### One sweep

It is one more job in the `*/5 * * * *` list in `src/server/cron.ts`. `runScheduled` isolates each job, so a failure here
cannot stop scheduled posts.

1. Enroll new users.
2. Read up to 25 due enrollments and their facts, and pick each user's step.
3. Claim the step. Both statements run in one D1 batch, so two overlapping sweeps cannot both win. No returned row means that
   this sweep does not send.

   ```sql
   INSERT INTO email_send (id, campaign, step, user_id, status, claimed_at)
   SELECT :id, e.campaign, :step, e.user_id, 'sending', :now
   FROM email_enrollment e JOIN user u ON u.id = e.user_id
   WHERE e.campaign = :campaign AND e.user_id = :user_id AND e.status = 'active' AND e.next_at = :seen_next_at
     AND NOT EXISTS (SELECT 1 FROM email_suppression s WHERE s.email = lower(u.email))
   ON CONFLICT DO NOTHING
   RETURNING id;

   UPDATE email_enrollment SET next_at = :now + 86400000
   WHERE campaign = :campaign AND user_id = :user_id AND next_at = :seen_next_at;
   ```

4. Send, with the row's `id` as `Idempotency-Key`. Then set `sent` and `provider_id`.
5. Retry rows that have been `sending` for more than five minutes, with the same key. Resend
   [remembers a key for 24 hours](https://resend.com/docs/dashboard/emails/idempotency-keys) and does not send twice. After
   24 hours the row becomes `uncertain` and is never retried.

A refused address or payload is `failed` and goes to `captureServerException`. A rate limit, quota error or outage leaves the
row `sending` for step 5. If a deploy changed the copy between two tries, Resend answers 409 because the content differs from
the first try. Treat that as sent, because a missed email is better than a repeated one.

At most 25 sends every five minutes is 7,200 a day, far above the need. `next_at` moves 24 hours from the last send, so a
user never gets two emails in a day, and mail arrives near the hour they signed up. A second campaign would need a check on
the user's latest `email_send`. Add it then.

## 4. Email templates

**Use the installed `react-dom/server` and one layout component.** An email is data: a subject, paragraphs and one button. One
function turns it into HTML, and another turns the same data into plain text, so the two cannot differ. Every send has both.

I built a test Worker for each choice and ran it locally in workerd. Both rendered:

| | Bundle of the test Worker, gzip | Notes |
| --- | --- | --- |
| `react-dom/server` | 103 KB | Already in the app for page rendering, so the real increase is smaller |
| `react-email` 6.11 with `@react-email/render` 2.3 | 294 KB | Two new dependencies. `@react-email/components`, which most guides use, is deprecated on npm. |

React Email earns its size once emails need columns, images or Outlook-specific buttons. The registry stays the same if we
switch.

**Words.** Add `src/i18n/locales/en/emails.ts`, in English only. The localization workflow translates it later, as it does the
app. The sweep loads `loadI18n(profile.locale)` and sets `lang` and `dir` on the email. The file joins the catalog that
browsers download. That is a few kilobytes for eight short emails, and splitting it out would need changes to the i18n checks.

## 5. Compliance

This section is engineering guidance, not legal advice.

- **Keep the two kinds apart.** Sign-in codes and call-limit notices stay on Cloudflare in `src/server/email.ts` and ignore
  the suppression list. Drips use another module, provider and sending subdomain. No code path can send a drip through
  `env.EMAIL`.
- **Consent.** Add an unticked checkbox to onboarding's You step, which comes before the agent step where users get stuck.
  Resend's [acceptable use policy](https://resend.com/legal/acceptable-use) requires recipients who "explicitly opted in".
  US law allows opt-out, but many other countries require consent, and Glendy has users in many languages.
- **One-click unsubscribe.** Each drip carries both headers from [RFC 8058](https://www.rfc-editor.org/rfc/rfc8058), and the
  DKIM signature must cover them:

  ```
  List-Unsubscribe: <https://<host>/api/email/unsubscribe/<send id>>
  List-Unsubscribe-Post: List-Unsubscribe=One-Click
  ```

  The `POST` needs no cookie and answers 200 without a redirect. The CSRF middleware in `src/start.ts` covers server functions
  only, so it does not block the call. `signUntil` in `src/server/signing.ts` does not fit, because its links expire and break
  when the key rotates. US law wants the link to
  [work for at least 30 days](https://www.ftc.gov/business-guidance/resources/can-spam-act-compliance-guide-business). A random
  send id never expires.
- **Preferences page.** The footer link opens `/email-preferences/<send id>`, signed out. It shows one switch. A `GET` changes
  nothing, because mail scanners open links. Signed-in users reach the same switch from the account menu. Add categories when
  there is a second kind of marketing email.
- **Footer.** It has the company name, the postal address, why the person gets the email, and the unsubscribe link. The FTC
  accepts a street address, a registered PO box or a private mailbox. The address is a deployment variable, and without it no
  drip goes out.
- **Privacy policy.** Name the new provider, describe the opt-in, and fix the current opt-out sentence, in the PR that adds
  the provider.

## 6. Deliverability and Cloudflare Email Service

Checked against Cloudflare's documentation on 2026-12-29.

| Question | Answer |
| --- | --- |
| Can it send to any address? | Yes, on Workers Paid with an onboarded sending domain. On Workers Free it reaches verified addresses only. ([limits](https://developers.cloudflare.com/email-service/platform/limits/)) |
| Can it send marketing email? | **No.** "Email Service supports transactional email only." ([FAQ](https://developers.cloudflare.com/email-service/reference/faq/)) |
| Daily quota | Per account, starts "conservative", and grows with reputation. Cloudflare does not publish the number. Over it, sends fail with `E_DAILY_LIMIT_EXCEEDED`. ([limits](https://developers.cloudflare.com/email-service/platform/limits/)) |
| Other limits | Burst limits per zone, 50 recipients and 25 MiB per email. ([limits](https://developers.cloudflare.com/email-service/platform/limits/)) |
| Cost | 3,000 emails a month included, then $0.35 per 1,000. ([pricing](https://developers.cloudflare.com/email-service/platform/pricing/)) |
| Bounces and complaints | It suppresses those addresses by itself. ([suppressions](https://developers.cloudflare.com/email-service/concepts/suppressions/)) |
| Webhooks | None. Delivery events arrive through a Queue. ([event subscriptions](https://developers.cloudflare.com/email-service/reference/event-subscriptions/)) |
| Unsubscribe headers | Allowed. ([headers](https://developers.cloudflare.com/email-service/reference/headers/)) |

It could deliver drips, but its rules forbid them. The
[service terms](https://www.cloudflare.com/service-specific-terms-developer-platform/) limit it to messages "sent in response
to a specific customer interaction to facilitate an agreed-upon transaction or update such customer". A daily feature lesson
is hard to fit in there. Sign-in codes share the account and its quota, so a suspension or a used-up quota would **lock people
out of Glendy**. That is why drips need another provider.

### Which provider

| | Cost | For this design |
| --- | --- | --- |
| **Resend** (recommended) | [Free](https://resend.com/pricing): 3,000 a month, 100 a day. Pro: $20 a month for 50,000, no daily cap. | Plain `fetch`, idempotency keys, signed webhooks, automatic suppression |
| Postmark | [From $15 a month](https://postmarkapp.com/pricing) for 10,000 | Keeps broadcast mail in a separate stream |
| Amazon SES | [Usage-based](https://aws.amazon.com/ses/pricing/), cheapest at volume | Most setup: AWS account, request signing, bounce handling |

**Volume.** The public `/open` page showed 66 sign-ups in seven days, about nine a day. If all of them opted in and got seven
emails each, that is about 66 emails a day and 2,000 a month. Resend's free plan covers it, but a launch day could pass 100 a
day. Sends over the cap wait for the next day.

**One thing to ask Resend first.** Its docs call event-driven, one-to-one mail
[transactional and product updates marketing](https://resend.com/docs/email-types), and sell a separate marketing plan priced
by contacts. An onboarding sequence sits between the two. Ask which plan it needs before PR 2.

**Setup.** Send from a subdomain that only drips use, so their reputation stays apart from sign-in mail. Gmail
[wants spam complaints under 0.1% and never 0.3%](https://support.google.com/mail/answer/81126). Resend's own limits are 0.08%
for complaints and 4% for bounces. A webhook at `/api/webhooks/resend` checks the signature on the raw body, as
`src/server/billing/webhook-route.ts` does for Stripe, and adds bounces and complaints to `email_suppression`.

`RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET` go in `scripts/optional-secrets.ts`. A deployment without them sends no drips and
loses nothing else. This keeps the one-token rule in `AGENTS.md`, which leaves other providers' keys out of scope.

## 7. Preview, test and dry run

- **Preview.** `/dev/emails`, for development only like `src/routes/dev.mascot.tsx`. It shows every step as HTML and plain
  text, in any language, at phone and desktop width.
- **Test send.** A button on that page sends the step to `DRIP_TEST_TO` from `.dev.vars`. The address is not an input, so the
  page cannot mail a user. Without a real key, mail goes to a new `scripts/fake-resend.ts`, like the other `scripts/fake-*.ts`.
- **Dry run.** Add `onboardingEmails` to `src/lib/feature-flags.ts`. When the flag is off for a user, the sweep does everything
  except the provider call and writes `dry_run`. We can then read from D1 who would have got what, and when.
- **Rollout.** Turn the PostHog flag on for Thomas, then for a share of users. For everyone, set its Worker variable, so that
  a PostHog outage cannot turn sends into dry runs. Before each step, delete the `dry_run` rows and enrollments of the users
  who go live, because a `dry_run` row blocks the real send.
- **Off switch.** Turn the flag and the variable off. The next sweep sends nothing.
- **Results.** Capture `drip_email_sent` and `drip_email_unsubscribed` with the campaign and step, never an address or name.
  Compare the onboarding funnel for users with the flag on and off. Leave open tracking off, because mail apps preload images
  and make it unreliable.

## 8. Power-user outreach

**The app should not send these emails.** They are personal notes from Thomas, and a reply should land in his inbox. Sent by
the app, they would need unsubscribe headers and a footer, which defeats their purpose. Resend also bans mail to people who
did not opt in.

| Today, in the bot | Proposed owner |
| --- | --- |
| Rank the top 10 by MCP calls, each Monday | Code |
| Leave out founder and test accounts | Code, from a variable. Plus-addressed variants count as the same address. |
| Leave out people contacted in the last 30 days | Code, from `outreach_contact` |
| Gather what each person built | Code, as facts |
| Write the draft | Bot |
| Approve, edit and send | Thomas, from his mailbox |
| Record that it was sent | Bot or Thomas, through an operation |
| Daily summary before 6 AM ET | Bot, from PostHog. D1 has no daily count, and one internal report does not justify a new counter. |
| Tuesday outreach to new sign-ups | Drop it when the onboarding drip goes live, so that nobody gets both |

Two operations in `src/server/outreach/` do the code part:

- `listOutreachCandidates(actor, { weekStart?, limit })` returns the ranked people with their facts.
- `recordOutreach(actor, { userId, contactedAt })` starts the cooldown. A retry with the same values changes nothing.

The ranking uses the last full week, Monday to Sunday UTC. That matches the Monday 9 AM ET run closely.

```sql
SELECT u.id, u.name, u.email, sum(w.call_count) AS calls
FROM agent_call_weekly_usage w JOIN brand b ON b.id = w.brand_id JOIN user u ON u.id = b.owner_user_id
WHERE w.week_start_ms = :week_start
  AND NOT EXISTS (SELECT 1 FROM outreach_contact o WHERE o.user_id = u.id AND o.contacted_at > :now - 2592000000)
  AND NOT EXISTS (SELECT 1 FROM email_suppression s WHERE s.email = lower(u.email))
GROUP BY u.id ORDER BY calls DESC LIMIT 50;
```

Code then removes the excluded accounts, keeps the top 10 and adds facts for each:

| Fact | Source |
| --- | --- |
| Carousels worked on, with titles | `carousel_revision` by `actor_user_id` in that week, joined to `carousel` |
| Exports | `carousel_export`, joined to `carousel` |
| Connected accounts | `social_connection` |
| AI apps, such as Claude Code or Cursor | `mcp_oauth_grant.client_info` |
| Free limit reached | `billing_analytics_event`, key `free_weekly_limit_reached:<user id>:<week start>` |
| Paid limit warnings | `agent_call_limit_alert` |
| Still in the onboarding drip | `email_enrollment` |

These counts run a little below PostHog, which also logs failed, refused and unmetered calls. For a ranking that is fine.

**How the bot calls them.** Offer both as MCP tools, visible only to the user ids in a new Worker variable. Any agent Thomas
connects can then do the writing, so nothing depends on one bot. The result holds other users' names, addresses and carousel
titles. The operation itself must check the variable, and an empty variable must refuse everyone. A PostHog flag is not enough
to protect this data.

## 9. Onboarding sequence

The first email goes out an hour after enrollment, then at most one a day for 14 days. The days below are for someone who
connects an agent on day 1 and then does what each email suggests. A slower user gets the same emails later, or not at all.
All copy is a draft.

| Order | Step key | Teaches | Sent only when | Button opens |
| --- | --- | --- | --- | --- |
| 1, day 0 | `connect_agent` | Connect Claude, ChatGPT, Codex or Cursor | No agent connected | `/onboarding/agent` |
| 2, day 3 or later | `connect_agent_help` | The tutorial video, and reply for help | Still no agent connected | The tutorial video |
| 3, day 1 | `first_carousel` | A prompt to paste into the agent, with starter styles | Agent connected, no carousel designed | `/carousels` |
| 4, day 2 | `connect_account` | Connect Instagram or Facebook. Instagram needs a Creator or Business account. | Agent connected, no account connected | `/posts` |
| 5, day 3 | `uploads` | Add your own photos and use them on slides | Agent connected, no uploads | `/uploads` |
| 6, day 4 | `own_style` | Turn a look you like into your own style | Carousel designed, no own style | `/styles` |
| 7, day 5 | `schedule_post` | Schedule a carousel from the calendar | Carousel designed, account connected, no post yet | `/calendar` |
| 8, day 7 or later | `check_in` | Ask what is blocking them. Replies go to a person. | Agent connected | Reply |

- Steps 3 to 8 need a connected agent, because the app is closed without one. Someone stuck there gets two emails and then
  silence, not lessons about pages they cannot open.
- An active user gets few emails. Someone who has done everything gets only `check_in`.
- Add an auto-replies step when that flag opens to everyone.
- Leave the paid plan out. Glendy already tells users in the product when they reach a limit.

## 10. PR plan

Each PR does one job and can merge without the next. No user gets an email before PR 6.

| PR | Ships | Verified by |
| --- | --- | --- |
| 1. Consent and preferences | The two `profile` columns, `email_suppression`, the checkbox, and the switch in the account menu | Tests on the migrated test database. `npm run verify` for onboarding, box ticked and not. |
| 2. Provider | Resend client, `scripts/fake-resend.ts`, webhook, optional secrets, `SELF_HOSTING.md`, privacy policy | Tests for signatures, retries and 409. One real send to Thomas, with the headers and DKIM read in the raw message. |
| 3. Templates | Layout, HTML and text rendering, `/dev/emails`, test send | Screenshots at two widths, and a right-to-left language. Test sends opened in Gmail and Apple Mail. |
| 4. Engine, dry run only | `email_enrollment`, `email_send`, the sweep, unsubscribe route and preferences page | Tests with a fake clock: overlapping sweeps, a crash after the claim, unsubscribe between claim and send, day 14 |
| 5. Onboarding steps | The eight steps, facts query and English copy | A test per step's `when`. A week of dry-run rows in production, read by Thomas. |
| 6. Go live | The real send behind the flag, PostHog events | Thomas alone first, then a share of new users. Watch bounces and complaints. |
| 7. Outreach | `outreach_contact`, the two operations and MCP tools | Tests for cooldown, exclusions and a refused caller. One Monday's list compared with the bot's. |

PR 7 needs only `email_suppression` from PR 1, so it can come earlier. If the bot is the bigger problem, do 1, 7, then the rest.

## 11. Decisions for Thomas

| # | Decision | Recommendation |
| --- | --- | --- |
| 1 | Add an email provider? Which one? | Resend on the free plan, after it confirms the right plan for an onboarding sequence |
| 2 | Opt-in or opt-out? | Unticked checkbox. It will reach fewer people than emailing everyone. |
| 3 | Do existing users get the sequence? | No. New sign-ups only. |
| 4 | Sender name, reply address and subdomain | Thomas's name with a reply address he reads, on a subdomain only drips use |
| 5 | Which postal address goes in the footer? | A registered PO box or private mailbox, not a home address |
| 6 | Pace and length | At most one a day, 14 days, up to eight emails |
| 7 | One marketing switch or categories? | One |
| 8 | Who sends power-user emails? | Thomas, from his mailbox. Code never sends them. |
| 9 | Does the daily summary move into code? | No. Leave it with the bot and PostHog. |
| 10 | How long is the dry run? | One week |

### Not verified

- How Resend classifies this sequence, and whether Glendy already has an account there.
- How the emails look in real mail apps. The template test covers rendering in workerd only.
- Cloudflare's daily quota for the production account.
- How the bot works, beyond the description Thomas gave.
