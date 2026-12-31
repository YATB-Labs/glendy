# Glendy

Glendy helps creators plan, make and publish content. It turns a TikTok or Instagram video into a carousel, posts to TikTok, Instagram and Facebook on a schedule, and gives your AI agent all of it through an MCP server. It runs on one Cloudflare account.

**Run your own:** [SELF_HOSTING.md](SELF_HOSTING.md) goes from a clone to a deployment, and has a section to hand to a coding agent.

**Try it locally:** `npm ci && GLENDY_LOCAL_BINDINGS=1 npm run run-glendy`. It needs Node 22 and Docker, and uses fake platforms, so no accounts and no cost.

**Found a security problem?** See [SECURITY.md](SECURITY.md).

## Stack

- [TanStack Start](https://tanstack.com/start) with React 19, TypeScript in strict mode, and Tailwind CSS 4.
- Cloudflare Workers through the official `@cloudflare/vite-plugin` (scaffolded with `create-cloudflare --framework=tanstack-start`).
- [Better Auth](https://better-auth.com) for authentication, stored in D1 through [Drizzle ORM](https://orm.drizzle.team).

## Cloudflare products

| Need | Product | Where |
| --- | --- | --- |
| Hosting and server code | Workers (with Static Assets) | `wrangler.jsonc`, `vite.config.ts` |
| Database | D1, binding `DB` | `src/server/db/`, `drizzle/` migrations |
| Sign-in codes and email verification | Email Service, `send_email` binding `EMAIL` | `src/server/email.ts` |
| Bot protection on auth forms | Turnstile | `src/components/turnstile.tsx`, captcha plugin in `src/server/auth.ts` |
| Abuse limits on auth endpoints | Workers Rate Limiting, bindings `AUTH_LIMITER` and `OTP_LIMITER` | `src/routes/api/auth/$.ts` |
| Comment auto-replies: each send at most once, a queue per account behind Instagram's limits, and a five-minute recovery and retention sweep | Workflows (binding `REPLY`), Cron Triggers, D1 `reply_rate` and `reply_lane` for the limits | `src/server/replies/`, [docs/design/auto-replies.md](docs/design/auto-replies.md) |
| Agents upload local files without passing them through MCP | Signed PUT URLs to `/api/media-uploads/$token` (`src/server/signing.ts`) that store into `staging/` of the `MEDIA` bucket, a lifecycle rule on `staging/`, the library's own `brand_asset` rows (`uploading` until finalized), `MEDIA_UPLOAD_LIMITER`. A video goes up in signed parts to `/api/media/{id}/parts/{n}`, an R2 multipart upload, and becomes a `media` row to publish | `src/server/library/media-upload.ts`, `src/server/publish/agent-upload.ts` |
| The snapshot of the public metrics page at `/open` | KV, binding `KV` | `src/server/open-metrics.ts` |
| One cached copy of `/open` and `/api/open` for every visitor. Off for every other page: it would keep signed-in ones | Workers Cache, on the `SharedPage` entrypoint alone (`exports` in `wrangler.jsonc`) | `src/server/shared-page.ts` |
| Secrets | Wrangler secrets (`.dev.vars` locally) | `secrets.required` in `wrangler.jsonc`, `scripts/optional-secrets.ts` |

This table covers the main uses. [SELF_HOSTING.md](SELF_HOSTING.md#reference-cloudflare-products) lists every product and how to set it up.

KV holds only that snapshot. Sessions live in D1 because KV is eventually consistent, so a sign-out or revoked session can stay valid at other locations for up to a minute. Rate limits use the Rate Limiting binding, which is built for counters, instead of read-modify-write on KV keys.

## Non-Cloudflare exceptions

| Dependency | Why |
| --- | --- |
| Better Auth (library, runs inside the Worker) | Cloudflare has no first-party end-user auth product. Cloudflare Access covers workforce and Zero Trust access, not customer sign-up. Better Auth runs on Workers and stores everything in D1, so no external auth service is involved. |
| Google OAuth | Requested sign-in method. Google is the identity provider by definition. |
| Drizzle ORM (library) | Typed queries and migrations on top of D1. Not a hosted service. |
| PostHog | Product analytics, feature flags, experiments, and error tracking. |

## What differs per deployment

`wrangler.jsonc` names no account, database ID or domain. Each deployment gives its own in the environment ([.env.example](.env.example)), and `vite build` lays them over `wrangler.jsonc` in the config that `wrangler deploy` reads, `dist/server/wrangler.json` (`scripts/deploy-config.ts`). A deploy that lacks one fails before it touches anything.

## Local development

Requirements: Node 22+, npm, and a running Docker engine.

```sh
npm ci
npm run run-glendy                    # a fake .dev.vars if there is none, migrations, fake platforms and the app
```

Or run the parts yourself:

```sh
cp .dev.vars.example .dev.vars        # then set BETTER_AUTH_SECRET and TOKEN_ENCRYPTION_KEY: openssl rand -base64 32
npm run db:migrate:local              # creates the local D1 database under .wrangler/
npm run starters:r2                   # downloads the starter styles' slides to local R2
npm run fake:tiktok                   # fake TikTok on :3101, for connecting accounts locally
npm run fake:meta                     # fake Meta (Instagram and Facebook Pages) on :3102
npm run fake:apify                    # fake Apify on :3103
npm run fake:ai                       # fake AI server on :3104
npm run fake:youtube                  # fake Google and YouTube on :3105
npm run dev                           # http://localhost:3000
```

Set `AI_GATEWAY_BASE_URL=http://localhost:3104` in `.dev.vars` to use the fake AI server. Empty, model calls go to your real AI Gateway with `AI_GATEWAY_TOKEN`, in the account `CLOUDFLARE_ACCOUNT_ID` names in `.env.production.local`, and spend money.

A team that keeps its values in Infisical uses `npm run env:pull` in place of the copy. See [docs/dev-setup.md](docs/dev-setup.md).

With `GLENDY_LOCAL_BINDINGS=1`, local dev needs no Cloudflare login. Transcripts (Workers AI) and upload search (Vectorize) have no local version, so they are off then, and use your account otherwise.

- D1 and Rate Limiting run as local simulations.
- The `EMAIL` binding is simulated. Each email prints to the dev server log with its subject, which contains the code (for example `Subject: Verify your email: 123456`).
- `.dev.vars.example` holds Cloudflare's public Turnstile test keys, which always pass. The widget shows a "for testing only" banner.
- Google sign-in is hidden while `GOOGLE_CLIENT_ID` is empty.

Checks:

```sh
npm run check          # typecheck, lint, unit tests, production build
npm run verify:flow    # end-to-end proof of the whole flow (see below)
```

`npm run verify:flow` starts its own dev server on the `BETTER_AUTH_URL` port (stop `npm run dev` first) and drives your installed Google Chrome headlessly through `playwright-core`. Each run starts on its own copy of a migrated, seeded local state (`scripts/verify-state.ts`), so it needs no `db:migrate:local`. It reads each emailed code from the `EMAIL` binding's local log and reads D1 and R2 straight from that state's files. It also starts the fake TikTok server (`scripts/fake-tiktok.ts`), which the `TIKTOK_*` values in `.dev.vars.example` point at. Its checks include uploading a video and a photo on `/publish` and posting them to TikTok (with every Direct Post setting), Instagram and a Facebook Page, Instagram and Facebook Page connect against the fake Meta server, and that connecting a TikTok account imports its profile, every post and each post's cover through the `ACCOUNT_SYNC` Workflow. Run it at most once a minute: the code-sending limit is 5 per minute per IP, and a second run inside that window fails with `429 RATE_LIMITED`. `npm run verify:flow -- --features carousels,takes` runs only what those features need, and `npm run verify` picks the features from the branch's changed files and runs their scripts with one PASS or FAIL line each (see `.claude/skills/verify/SKILL.md`).

- Guards redirect correctly for each kind of viewer.
- Sign-up, the emailed code, and all three onboarding steps (About you, Brand, Connect) work end to end. A reload resumes on the right step, a later step can't be opened early, and Back keeps the saved answers. The profile and brand rows are checked in D1.
- TikTok connect: Continue and the server both refuse to finish without an account; cancelling, unticking a permission, connecting two accounts, reconnecting the same one, and replaying a used callback each show the right result; tokens are stored sealed.
- Email-code and password login work.
- A second sign-up cannot replace an existing password.
- Turnstile is enforced, disabled endpoints return 404, cross-site server function calls get 403, and the code-send limiter returns 429.

## Environment and secrets

Secrets are set on the Worker, and `vars` in `wrangler.jsonc` or, for one deployment, in its environment. [SELF_HOSTING.md](SELF_HOSTING.md) says where each value comes from.

| Name | Required | Purpose |
| --- | --- | --- |
| `DB` | Binding | D1 database `glendy-db` |
| `EMAIL` | Binding | Email Service sender |
| `AUTH_LIMITER`, `OTP_LIMITER` | Binding | Rate limits (30 auth POSTs and 5 code sends per minute, per IP and path) |
| `MEDIA` | Binding | R2 bucket `glendy-media`: Glendy's copies of post covers, at `accounts/{accountId}/posts/{postId}/cover`, and files uploaded to publish, at `brands/{brandId}/media/{mediaId}`. The bucket is private: platforms that fetch media get an hour-long signed URL (`/api/media/{id}/file`). Two prefixes are public, and their files are not in the repo: the starter styles' slides under `starter-styles/`, which `/starter-styles/{key}` serves, and the marketing site's files under `site/`, such as the founder photo at `site/founder/thomas.jpg`, which `/site/{key}` serves. For local dev, copy one from the real bucket with `wrangler r2 object get glendy-media/site/founder/thomas.jpg --remote --file thomas.jpg`, then `wrangler r2 object put glendy-media/site/founder/thomas.jpg --file thomas.jpg --content-type image/jpeg --local`. |
| `MEDIA_UPLOAD_LIMITER` | Binding | Rate limit on `request_media_upload`: 20 calls per minute per user, each up to 20 files and 5 video URLs |
| `KV` | Binding | KV namespace for the snapshot of the public metrics at `/open`. The build variable `KV_NAMESPACE_ID` names an existing one. Without it, the first deploy makes one |
| `ACCOUNT_SYNC` | Binding | Workflow `glendy-account-sync`: imports an account's profile, posts and metrics after it connects |
| `PUBLISH` | Binding | Workflow `glendy-publish`: posts one `publish_job` to its platform and records each status |
| `VIDEO_IMPORT` | Binding | Workflow `glendy-video-import`: downloads one video an agent gave by public URL into `MEDIA` (`src/server/publish/import-video.ts`) |
| `REPLY` | Binding | Workflow `glendy-reply`: what one matched Instagram comment gets (a public reply, a private message), each send at most once. See [docs/design/auto-replies.md](docs/design/auto-replies.md). |
| `IMAGE_GENERATE` | Binding | Workflow `glendy-image-generate`: makes one image for the MCP tool `generate_image`, saves it in Uploads and settles the wallet (`src/server/library/generate-image.ts`) |
| `BRAND_CLEANUP` | Binding | Workflow `glendy-brand-cleanup`: deletes the files and search vectors of a deleted brand (`src/server/team/cleanup-workflow.ts`) |
| Cron `*/5 * * * *` | Trigger | `scheduled` in `src/server.ts`: `recoverReplies` prunes reply activity past 30 days, settles sends lost mid-call and restarts lost Workflow starts. `refundAbandonedImages` refunds images still generating after an hour. `emailReplies` emails guests about the team's replies to their video comments. `syncDriftedSeats` sets a plan's seats in Stripe to the brand's member count when an earlier try failed. |
| Cron `0 13,18,23 * * *` | Trigger | `scheduled` in `src/server.ts`: `syncConnectedAccounts` starts `ACCOUNT_SYNC` for every active account with View posts (8 AM, 1 PM and 6 PM EST). The `account_sync` table is the ledger: an account with a running row joins it, and one with a row from the last 5 minutes is skipped, so the cron, the Refresh posts button and the `sync_posts` MCP tool can't pile up. A row running over an hour is marked failed (`stale`). |
| Cron `0 0 * * *` | Trigger | `scheduled` in `src/server.ts`: `refreshOpenMetrics` counts the public metrics up to the UTC day that just ended. It does nothing without a launch day ([SELF_HOSTING.md](SELF_HOSTING.md#open-metrics)). `pruneYoutubeData` deletes YouTube data before it goes 30 days without a refresh. |
| Cron `0 15 * * mon-fri` | Trigger | `scheduled` in `src/server.ts`: `reportUnconnected` tells Loops who signed up 2 to 7 days ago and never connected an agent, then `reportFreeCallsReset` whose free weekly MCP calls came back (10 AM EST). It does nothing without `LOOPS_API_KEY`. |
| `BETTER_AUTH_SECRET` | Yes | Signs sessions and tokens. `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | Yes | Public origin, such as `https://glendy.example.com` |
| `EMAIL_FROM` | Yes | Sender address on a domain onboarded to Email Service |
| `TURNSTILE_SITE_KEY` | Yes | Turnstile widget site key (public) |
| `TURNSTILE_SECRET_KEY` | Yes | Turnstile secret key |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | No | Google OAuth client, for sign-in and for connecting YouTube channels. An empty value hides the Google button and the YouTube card. |
| `YOUTUBE_CONNECT_ENABLED` | `vars` | `"true"` offers YouTube to every user on the connect screens, once the Google project has the YouTube APIs, scopes and redirect URI ([SELF_HOSTING.md](SELF_HOSTING.md#youtube)). While `"false"`, access follows the PostHog flag `youtube-connect`. |
| `YOUTUBE_API_BASE_URL` | `vars` | Replaces Google's hosts for YouTube. Empty uses Google. `.dev.vars` sets it to the fake server on `http://localhost:3105`. |
| `META_WEBHOOK_VERIFY_TOKEN` | Before the webhook or auto replies go on | The verify token typed into the Meta app's Instagram webhook (callback `<origin>/api/webhooks/instagram`). `GET /api/webhooks/instagram` echoes Meta's challenge only when it matches, and answers 403 while it is unset. Deliveries are verified with `META_APP_SECRET` (`x-hub-signature-256`). Any value locally. |
| `META_APP_ID`, `META_APP_SECRET` | No | The Meta app. Without it, the Instagram and Facebook cards are hidden. Instagram accounts and Facebook Pages connect through its Facebook Login for Business (Instagram API with Unified Login). Locally they can be any value: the fake server accepts them. |
| `TOKEN_ENCRYPTION_KEY` | Yes | Seals social-account OAuth tokens in D1 (AES-256-GCM). `openssl rand -base64 32`. Changing it without rotation makes every stored token unreadable. |
| `SLACK_BOT_TOKEN`, `SLACK_ALERTS_CHANNEL_ID`, `SLACK_BILLING_ALERTS_CHANNEL_ID` | No | `SLACK_BOT_TOKEN` is the bot token (`xoxb-…`) of a Slack app in your workspace (`src/server/slack.ts`, `chat.postMessage`). It posts the weekly external agent call alerts (`src/server/billing/weekly-usage.ts`): one each time a brand reaches a multiple of 100,000 calls in a Monday–Sunday UTC week, and one escalation past 1,000,000, to the channel `SLACK_ALERTS_CHANNEL_ID`. It posts billing events (`src/server/billing/slack-alerts.ts`) to the channel `SLACK_BILLING_ALERTS_CHANNEL_ID`. An alert whose channel or token is empty is not sent. Setup: create a Slack app, add the bot scope `chat:write`, install it, invite the bot to the channels, and set the secrets. The token is never logged. |
| `LOOPS_API_KEY` | No | API key of the Loops team that sends product updates (`src/server/loops.ts`). New sign-ups who keep the box on About you checked are added to its audience ([SELF_HOSTING.md](SELF_HOSTING.md#product-update-emails)). On weekdays, it also gets an event for each recent sign-up without an agent, and with billing on, one a week for each person whose free MCP calls came back. Without the key, the box is hidden and nothing is sent. |
| `LOOPS_API_BASE_URL` | `vars` | Replaces Loops' API URL. Empty uses Loops. `verify:flow` sets it to its fake server. |
| `TOKEN_ENCRYPTION_KEY_PREVIOUS` | Only while rotating | The old key, so tokens sealed with it still open. Every refresh re-seals with the current key. Remove it once no token uses the old key. |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | No | The TikTok app (Login Kit and Display API). An empty key hides the TikTok card. Locally they can be any value: the fake server accepts them. |
| `APIFY_API_TOKEN` | No | Fetches a post's video to convert. Without it, Convert fails. |
| `AI_GATEWAY_TOKEN` | No | Authenticates every model call to the AI Gateway. Without it, model features fail. |
| `TIKTOK_PUBLISH_ENABLED` | `vars` | Enables requesting `video.publish` for Direct Post. The active client must have that scope. Verify the media domain before publishing. |
| `TIKTOK_DIRECT_POST_AUDITED` | `vars` | Defaults to `"false"` while the Direct Post audit is pending. While not `"true"`, glendy refuses every TikTok post with `pending_review` (connect and sync still work); set `"true"` after the active app passes audit, when using the local fake, or for live posting tests. See [TikTok review](docs/app-review/tiktok.md). |
| `TIKTOK_AUTH_ORIGIN`, `TIKTOK_API_ORIGIN` | `vars` | TikTok's origins, set in `wrangler.jsonc`. `.dev.vars` overrides them to `http://localhost:3101` for the fake TikTok server, because TikTok only redirects to registered https URLs. |
| `AI_GATEWAY_ID`, `AI_GATEWAY_ACCOUNT_ID`, `AI_GATEWAY_BASE_URL` | `vars` | The Cloudflare AI Gateway. The account is `CLOUDFLARE_ACCOUNT_ID` from the deployment's environment. The Worker calls `https://gateway.ai.cloudflare.com/v1/<account>/<id>/<provider>`. `AI_GATEWAY_BASE_URL` replaces that prefix and stays empty except for the fake AI server in `verify:flow`. |
| `META_AUTH_ORIGIN`, `META_GRAPH_ORIGIN`, `META_INSTAGRAM_CONFIG_ID`, `META_PAGES_CONFIG_ID` | `vars` | Meta's origins, set in `wrangler.jsonc`, and two login configurations, from the deployment's environment. `.dev.vars` overrides them to the fake Meta server on `http://localhost:3102`. |
| `META_INSTAGRAM_VIEW_CONFIG_ID`, `META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID`, `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` | `vars` | One Instagram login configuration per selection in the connect picker (`META_INSTAGRAM_CONFIG_ID` is view and publish). An empty value makes that selection unavailable. The comment configurations are offered to users enabled by `comment-auto-reply`. See [docs/app-review/meta.md](docs/app-review/meta.md). |
| `COMMENT_AUTO_REPLY_ENABLED` | `vars` | `"true"` enables auto-replies for local development and the end-to-end tests. The production default is `"false"`, so signed-in access follows the PostHog flag. |
| `VIDEO_EDITING_ENABLED` | No | `"true"` in `.dev.vars` turns on video projects (`/videos`) for every user of a local run. Unset, as in production, access follows the PostHog flag `video-editing`, and without PostHog they're off. |
| `BILLING_ENABLED` | `vars` | `"true"` meters external agent (MCP) calls, 100 free per user each UTC week, or unlimited in a brand with the $20/month per person plan, turns on the prepaid wallet and the `generate_image` tool it pays for, and shows Billing in the sidebar (`src/server/billing/`). `"false"` in `wrangler.jsonc` and for self-hosted builds: MCP calls are unlimited and `/billing` doesn't exist. Locally, `BILLING_ENABLED=true npm run dev` turns it on (`vite.config.ts`). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | With `BILLING_ENABLED` | The Stripe secret or restricted key (`sk_`/`rk_` plus `test_` or `live_`) and the signing secret of the webhook endpoint `<origin>/api/webhooks/stripe`. The key's mode fixes the mode every Stripe object must carry: a missing or malformed key fails closed, and a session, subscription or event of the other mode is refused, so test and live never mix. The endpoint (one per mode, each with its own signing secret) subscribes to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed`. The Customer Portal is where a call plan is canceled and its card changed. The app itself sets the quantity to the brand's member count (`src/server/billing/seats.ts`). Save the portal's default configuration once per mode, with quantity and price changes off: cancel at period end with a reason, payment method, invoice history, and customer name, email, address and tax ID. Local dev uses a Stripe sandbox. |
| `STRIPE_CALL_PLAN_PRICE_ID` | No | The `price_…` ID of the call plan: $20 USD, monthly recurring, per unit (the quantity is the brand's member count, and everyone in it has unlimited MCP calls), in the same Stripe mode as `STRIPE_SECRET_KEY`. Checkout uses it and the webhook accepts only subscriptions on it. Unset or malformed, Subscribe answers `plan_unavailable` and no Stripe call is made. |
| `STRIPE_AUTO_REPLY_ADDON_PRICE_ID` | No | The `price_…` ID of the auto-reply add-on: $20 USD, monthly recurring, in the same Stripe mode as `STRIPE_SECRET_KEY`. A brand adds it to its call plan subscription from `/billing` to send auto-replies without the watermark. Unset or malformed, it can't be bought, and with billing on every auto-reply is signed. |

### Upload a local image over MCP

An agent with a file on its own disk uploads it in three steps, and the file never passes through the MCP:

1. `request_media_upload` with each file's path, type and exact size returns one signed PUT URL per file (15 minutes), the headers the PUT must send, and the `curl` command for the first file.
2. PUT the file to its URL:

   ```sh
   curl -sS -f -X PUT -H 'content-type: image/jpeg' -H 'content-length: 428762' --upload-file '/Users/me/photo.jpg' '<uploadUrl>'
   ```

3. `finalize_media_upload` with the `uploadTokens` checks each file's real bytes, adds it to the brand's Uploads and returns an `uploadId` for a `create_frame` photo layer's `photoId`. Finalizing again returns the same `uploadId`.

Each URL takes only its file's declared content type and exact size, and only until the file is finalized. The URL's signature is the only credential, so this needs no Cloudflare API token. `npm run verify:mcp-local-uploads` runs the flow against a local Worker.

### Upload and post a video over MCP

The same two tools take an MP4 or MOV up to 1 GiB, from the agent's disk or from a public URL. A local file goes up in 25 MiB parts:

1. `request_media_upload` returns the video's `uploadCommand`, one shell line that sends every part with `curl`. A client without a shell PUTs each `partBytes` slice to `partUrl`, with `{partNumber}` counted from 1. The URL works for 6 hours, and a part can be sent again.
2. `finalize_media_upload` joins the parts, reads the video with ffmpeg and returns a `mediaId` with its length and size. If parts are missing, it names them in `missingParts`.
3. `list_post_targets` with `mediaIds` says which accounts can take it, and `schedule_post` with `mediaIds` posts it now, or later at `scheduledAt`. A Reel's `cover` can be a frame of the video, or a picture in Uploads by its `uploadId`.

For a video at a public URL, give `request_media_upload` its `videoUrls` (up to 5) in place of `files`. Nothing is sent: a Workflow downloads each file straight into R2, 8 MiB at a time. `finalize_media_upload` waits up to 20 seconds for the download, and answers `in_progress` when it needs another call. The link must be public HTTPS and lead to the file itself, not to a page that plays it. The guard is the one `upload_media` uses for images (`src/server/remote-file.ts`), and it runs again on every redirect.

`npm run verify:mcp-video` runs both flows against a local Worker, the ffmpeg container and fake platforms. It needs Docker, and the internet for the public video.

## PostHog

Set `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN` and `VITE_PUBLIC_POSTHOG_HOST` to the public SDK values for your PostHog project: in `.env.local` for local dev, and in `.env.production.local` or **Workers Builds** for a deployment. Vite reads them at build time. The SDKs stay idle when either value is empty.

The Worker uses the same public project token to ask PostHog to evaluate flags remotely. This setup requires no PostHog runtime secret. `log` in `src/server/log.ts` writes structured entries to Cloudflare Workers Logs and, with that token, to PostHog Logs.

The browser captures pageviews, page leaves, Web Vitals, exceptions, and the sign-up and welcome story screen events. The Worker captures account creation, the finished welcome story, each saved onboarding step, connected, lost and disconnected accounts, how each post and auto-reply ended, approved AI apps, and exceptions. Signed-in analytics use the Glendy user ID. See [the onboarding funnel](docs/onboarding-funnel.md) for its events.

Register every application flag in `src/lib/feature-flags.ts` and import it where it is checked. Define PostHog rollout conditions in PostHog. Use `useFeatureFlagEnabled` for boolean flags and `useFeatureFlagVariantKey` for experiment variants from `@posthog/react`. Keep the existing experience as the fallback while a flag loads or when it is off. Use the experiment flag where the user sees the variant so PostHog records the exposure there.

The server evaluates `comment-auto-reply` and `video-editing` against `glendy_user_id` and `email`, which it sends with each check. An unverified email is sent as empty. PostHog doesn't save either one on the person, so don't look for them there. See [the auto-replies flag behavior](docs/design/auto-replies.md#flag).

### Error Tracking

`captureServerException` in `src/server/posthog.ts` sends an unexpected Worker failure to PostHog once, after the response. The `source` property says where it was caught: `server_function`, `worker` (a page or API route), `cron`, `workflow`, `durable_object` or `mcp_tool`. A report has the error names and stack frames, never the message, because database and provider messages can contain tokens or personal data. Workers Logs keep the message.

- A Workflow step is reported when it runs out of retries, not on each attempt. Export every Workflow through `trackWorkflow` in `src/server.ts`.
- Report something that broke without an exception with `captureProblem`, under a name of its own.
- Throw an `ExpectedError` (`src/server/expected-error.ts`), or a class that extends it, for a failure that is not ours to fix, such as a deleted post, a refusal by a platform or an expired login. It is not reported. A refused AI Gateway or Apify token, a request the AI provider rejects, or an AI or Apify outage that outlasts a step's retries is reported.

### Source maps

`npm run build` uploads the browser's and the Worker's source maps to PostHog, so stack traces show the original files. The upload needs two build variables:

| Name | Value |
| --- | --- |
| `HOG_PERSONAL_API_KEY` | An API key of a PostHog [service account](https://us.posthog.com/settings/organization-service-accounts), from the **Source map upload** preset (scope `error_tracking:write`) and limited to your Glendy project. The upload tool fixes the name; a personal key also works, but it stops when its owner leaves the organization. Store it as a secret. |
| `HOG_PROJECT_ID` | The PostHog project ID. |

For production, set both in the Cloudflare dashboard: the `glendy` Worker > **Settings** > **Build** > **Build variables and secrets**. For `npm run deploy`, set them in your shell. They are not Worker runtime secrets: a team on Infisical keeps them in the `/build` folder of `prod`, which `npm run env:push:prod` does not read, and edits them in both places. For PostHog EU or a self-hosted PostHog, also set `HOG_HOST`.

When either variable is missing, the build prints a warning, uploads nothing and passes. A failed upload does not fail the build either. The browser's maps are deleted after the upload, or after it fails, so the site never serves them. If one cannot be deleted, the build fails. The Worker's maps stay in `dist/server`, which is not public, for `wrangler deploy`.

### Privacy

`src/lib/posthog.ts` cuts the query and fragment from every URL before it is sent, because they can hold tokens. UTM tags and the referring domain are separate properties, so PostHog Web Analytics can still attribute a visit. The cost is that a report can't tell apart two pages that differ only by query. Web Vitals are sent without the element selectors and resource URLs that explain a slow page.

## Cloudflare Web Analytics

Optional. In the Cloudflare dashboard, open **Web Analytics**, choose your site's **Manage site**, and copy the `token` from its JS snippet. Set it as `VITE_PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN` where you set the PostHog values, and for production also in Infisical `prod` `/build`. It is public, and Vite reads it at build time. Left empty, no beacon is in the build.

The beacon loads only on `siteConfig.url` (`src/lib/site.ts`), never on localhost or the dev tunnel, and not on the pages rendered for exports. Cloudflare's automatic injection can stay on: the beacon stops itself when a page has a second copy.

## Changelog

Entries live in D1 (`changelog_entry`), not in this repository. They feed `/changelog`, its RSS feed and the app's What's new drawer. To publish one, write a Markdown file named `<yyyy-mm-dd>-<slug>.md` and run the script. Git ignores drafts and their images in `content/changelog/`, so they can go there.

```md
---
title: faster exports
date: 2026-12-22
version: v1.1
category: [Editor, Performance]
summary: one line under the title.
shortVideoUrl:
longVideoUrl:
prNumbers: []
inApp: true
---
- a bullet with `code`, **bold** and a [link](https://example.com).
```

```sh
npm run changelog:publish -- content/changelog/2026-12-22-faster-exports.md --draft            # local staff-only draft
npm run changelog:publish -- content/changelog/2026-12-22-faster-exports.md --draft --remote   # production draft
npm run changelog:publish -- --release faster-exports                                         # publish that saved draft as stored
npm run changelog:publish -- --release faster-exports --remote
npm run changelog:publish -- content/changelog/2026-12-22-faster-exports.md                   # local, live at once
npm run changelog:publish -- content/changelog/2026-12-22-faster-exports.md --remote          # production, live at once
```

`--draft` writes the row with `published_at` null and puts images at `changelog-drafts/` in `glendy-media`, served only to internal staff at `/changelog-draft-media/`. It refuses to overwrite a live entry. `--release <slug>` copies those objects to `site/changelog/`, rewrites the stored body to `/site/changelog/` URLs, and sets `published_at` to now. What's new unread uses `published_at`, so a draft does not count as seen or unseen until that moment.

Internal staff are the emails in the optional secret `INTERNAL_ADMIN_EMAILS` (comma-separated). Empty means nobody. This is not a brand admin: any customer can own a brand. Set it on the Worker (`npx wrangler secret put INTERNAL_ADMIN_EMAILS`) and locally in `.dev.vars`. Signed-in staff see labeled drafts on `/changelog` (English). Anonymous visitors, regular users, RSS, `/<lang>/changelog`, the sitemap, What's new, and `/site/` never see a draft or its images.

`[label](url)` shows a link. The URL must start with `https://` or `http://`, or be a path on this site such as `/blog`, with no spaces or parentheses. Anything else stays text. For a bold link, put the `**` inside the label.

A line of its own, `![alt](/site/changelog/v1-1/editor.webp =1600x1000)`, shows an image. The `=WIDTHxHEIGHT` size is optional and keeps the page from jumping as it loads. Images live in R2, not in this repository: put this one at `v1-1/editor.webp` beside the Markdown file. A live publish uploads it to `site/changelog/v1-1/editor.webp` in `glendy-media`. Browsers keep a public image for a year, so give a changed image a new file name.

Publishing the same slug again updates the entry. `version` orders entries published on the same day, and only the launch entry (v1.0) shows it. The categories are `CATEGORIES` in `src/lib/changelog.ts`. `inApp: true` also shows the entry in What's new, with an unread dot. To remove an entry: `npx wrangler d1 execute DB --remote --config dist/server/wrangler.json --command "DELETE FROM changelog_entry WHERE slug = 'faster-exports'"`.

When CLI credentials fail, the Cloudflare connector can do the same writes. Draft (do not put objects under `site/`):

1. `R2 put` `glendy-media/changelog-drafts/<file>` (example: `changelog-drafts/v1-6/editor.webp`) with the image's content type.
2. `INSERT INTO changelog_entry (slug, title, date, version, category, summary, short_video_url, long_video_url, pr_numbers, in_app, body, published_at, updated_at) VALUES ('…', '…', 'YYYY-MM-DD', 'v1.6', '["Editor"]', '…', NULL, NULL, '[]', 1, '…body with /changelog-draft-media/<file>…', NULL, unixepoch() * 1000) ON CONFLICT (slug) DO UPDATE SET title = excluded.title, date = excluded.date, version = excluded.version, category = excluded.category, summary = excluded.summary, short_video_url = excluded.short_video_url, long_video_url = excluded.long_video_url, pr_numbers = excluded.pr_numbers, in_app = excluded.in_app, body = excluded.body, updated_at = excluded.updated_at WHERE changelog_entry.published_at IS NULL;`

Publish that draft:

1. Copy each `changelog-drafts/<file>` object to `site/changelog/<file>`.
2. `UPDATE changelog_entry SET body = replace(body, '/changelog-draft-media/', '/site/changelog/'), published_at = unixepoch() * 1000, updated_at = unixepoch() * 1000 WHERE slug = '…' AND published_at IS NULL;`

Write entries in English. Their translations are in this repository, in `content/changelog/<slug>/<lang>.md`, and the localization workflow adds them after an entry is live (AGENTS.md, Languages). `/es/changelog` and the Spanish app's What's new show an entry in Spanish when it has one, and in English when it doesn't. The feed is English.

## Deployments

`npm run deploy` builds, applies the migrations and deploys. [SELF_HOSTING.md](SELF_HOSTING.md#2-deploy-the-core-app) covers the first deploy. The `workers.dev` and preview URLs are off on a custom domain, because sign-in only accepts the `BETTER_AUTH_URL` origin.

Production deploys on every push to `main` through [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/):

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Build command | `npm run check` (typecheck, lint, unit tests, production build; a failure stops the deploy) |
| Deploy command | `npx wrangler d1 migrations apply DB --remote --config dist/server/wrangler.json && npx wrangler deploy`. A deployment that [charges its users](SELF_HOSTING.md#billing-with-stripe) adds `--var BILLING_ENABLED:true` at the end |
| Build variables | The names in [.env.example](.env.example), with this deployment's values. The build fails, and nothing is deployed, while one of the first two groups is missing. The optional group shows values for a new deployment, not production's. |
| Preview builds | Off (previews would need their own secrets and database) |
| Node | 22, from `.node-version` |

The migrations command needs `--config`: `wrangler.jsonc` alone has no database ID.

**Adding a migration.** Change `src/server/db/schema.ts`, run `npm run db:generate`, commit the new file under `drizzle/`, and merge. The next build applies it to the remote D1 database before the new code goes live. Migrations must be backward compatible: the old code serves traffic until the deploy step finishes.

**Never rebuild a referenced table.** To change a CHECK or a column type, drizzle-kit rebuilds the table (copy, `DROP TABLE`, rename). On D1 the drop cascade-deletes every row that references it, and the migration still reports success. `npm run check:migrations` (part of `npm run check`) fails on any such migration. Add a column and backfill it instead. Enumerations use lookup tables rather than CHECKs for the same reason: adding a value is an `INSERT`.

**Never add a column with a computed default**, such as `DEFAULT (unixepoch() * 1000)`. SQLite refuses it once the table has rows, so it passes on an empty local database and stops the production deploy. Add the column without a default and backfill it with an `UPDATE`. `npm run check:migrations` fails on this too.

**Secrets.** Deploys never delete secrets, so each one reuses those already on the Worker. A new name in `secrets.required` must be on the Worker before the code that requires it is merged, or the deploy fails. A team on Infisical changes values there and runs `npm run env:push:prod` ([docs/dev-setup.md](docs/dev-setup.md)).

## How routing works

`src/lib/access.ts` is the single source of truth for who may enter which area. Each guarded route calls `guard(area)` in `beforeLoad`, which loads the viewer on the server and redirects when needed. `src/lib/access.test.ts` covers the full table.

| Viewer | Public (`/`) | Guest-only (`/login`, `/signup`) | `/onboarding` | `/accounts` |
| --- | --- | --- | --- | --- |
| Signed out | Allowed | Allowed | → `/login` | → `/login` |
| Signed in, onboarding not finished | Allowed | → `/onboarding` | Allowed | → `/onboarding` |
| Onboarding finished, no agent connected | Allowed | → `/mcp` | → `/mcp` | Allowed |
| Onboarding finished, agent connected | Allowed | → `/accounts` | → `/accounts` | Allowed |

After any successful sign-in, the client navigates to `/onboarding`, and the guard sends anyone who has finished it on to `/mcp` or `/accounts` (`homeOf`). A session whose email is not verified counts as signed out.

Existing users can always sign in on `/login`. New users can sign up unless the deployment was built with `VITE_PUBLIC_SIGN_UP_ENABLED=false`. Then `/signup` redirects to `/login`. The switch is in `src/lib/feature-flags.ts`.

Onboarding is the welcome story at `/onboarding/welcome` ([docs/onboarding-story.md](docs/onboarding-story.md)) and four steps: `/onboarding/you`, `/onboarding/brand`, `/onboarding/connect` and `/onboarding/agent`. `/onboarding` redirects to the first of these the user has not finished, derived from D1 on every request (`onboardingStatus` in `src/server/onboarding-progress.ts`), and to `/onboarding/start` once all are. The connect step is optional, and leaving it is saved. Earlier steps stay open for Back, and later steps redirect to the current one.

## How accounts are created

An account exists only after its owner proves the email address. Sign-up sends a sign-in code. Entering it creates the verified user, and a server function then attaches the chosen password through Better Auth's `setPassword`. The direct `/sign-up/email` endpoint is disabled. If it were enabled, an attacker could register someone else's email with the attacker's own password and keep that password after the real owner verified the address. Signing up again with an existing email signs the user in and leaves the original password untouched.

Password reset and resend endpoints are disabled in `src/server/auth.ts` (`disabledPaths`) until there is UI for them, so they cannot be used to send unsolicited email.

## Known follow-ups

- Password reset UI. Enable the matching endpoints, add them to the captcha `endpoints` list and to `OTP_SEND_PATHS`.
- Rate-limit code sends per recipient email as well as per IP, and group IPv6 addresses by /64.
- A "resend code" button on the code step.

## Where to change things

- Product name, tagline, and landing copy: `src/lib/site.ts`.
- Brand colors: the `--color-brand-*` tokens in `src/styles.css`.
- Onboarding steps and options: `src/routes/onboarding/`, with their server functions in `src/server/onboarding.ts`. Answers live in the `profile` and `brand` tables, and the rest of the progress in `onboarding_progress`, in `src/server/db/schema.ts`. After a schema change, run `npm run db:generate` and then `npm run db:migrate:local`.
- Auth methods and policies: `src/server/auth.ts`.
- Comment auto-replies: operations in `src/server/replies/`, the matcher and rule limits in `src/lib/replies.ts`, the pages under `src/routes/_app/replies.*`. Design: [docs/design/auto-replies.md](docs/design/auto-replies.md). Meta setup, App Review and go-live: [docs/app-review/meta.md](docs/app-review/meta.md#comment-auto-replies).

## License

[MITNC-1.0](LICENSE): MIT terms for everyone except Anthropic. It is source-available, not an OSI-approved open source license.
