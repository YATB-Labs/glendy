# Glendy

First MVP of Glendy, a YK Labs app. It ships a landing page, sign-up and login (email and password, email one-time code, Google), and a new-user onboarding flow. Product copy and branding are placeholders.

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
| Landing page waitlist and its confirmation email | D1 `waitlist` table, `EMAIL`, Turnstile, `OTP_LIMITER` | `src/server/waitlist/` |
| Bot protection on auth forms | Turnstile | `src/components/turnstile.tsx`, captcha plugin in `src/server/auth.ts` |
| Abuse limits on auth endpoints | Workers Rate Limiting, bindings `AUTH_LIMITER` and `OTP_LIMITER` | `src/routes/api/auth/$.ts` |
| Comment auto-replies: each send at most once, waits for the hourly caps, and a five-minute recovery and retention sweep | Workflows (binding `REPLY`), Cron Triggers, D1 `reply_rate` for the caps | `src/server/replies/`, [docs/design/auto-replies.md](docs/design/auto-replies.md) |
| Agents upload local files without passing them through MCP | Signed PUT URLs to `/api/media-uploads/$token` (`src/server/signing.ts`) that store into `staging/` of the `MEDIA` bucket, a lifecycle rule on `staging/`, the library's own `brand_asset` rows (`uploading` until finalized), `MEDIA_UPLOAD_LIMITER`. A video goes up in signed parts to `/api/media/{id}/parts/{n}`, an R2 multipart upload, and becomes a `media` row to publish | `src/server/library/media-upload.ts`, `src/server/publish/agent-upload.ts` |
| Secrets | Wrangler secrets, sourced from Infisical (`.dev.vars` locally) | `wrangler.jsonc` `secrets.required`, [docs/dev-setup.md](docs/dev-setup.md) |

KV is not used. Sessions live in D1 because KV is eventually consistent, so a sign-out or revoked session can stay valid at other locations for up to a minute. Rate limits use the Rate Limiting binding, which is built for counters, instead of read-modify-write on KV keys.

## Non-Cloudflare exceptions

| Dependency | Why |
| --- | --- |
| Better Auth (library, runs inside the Worker) | Cloudflare has no first-party end-user auth product. Cloudflare Access covers workforce and Zero Trust access, not customer sign-up. Better Auth runs on Workers and stores everything in D1, so no external auth service is involved. |
| Google OAuth | Requested sign-in method. Google is the identity provider by definition. |
| Drizzle ORM (library) | Typed queries and migrations on top of D1. Not a hosted service. |
| PostHog | Product analytics, feature flags, experiments, and error tracking. |

## Cloudflare account

Production runs on the `glendy` Worker in the **YATB** Cloudflare account (`2a59d9e0842dc0b3d920f591fe82702c`). The Wrangler config targets that account and its `glendy-return` D1 database (`f65cee70-0557-4b4a-88dd-b637e6779b09`). The [Cloudflare migration runbook](docs/infra/cloudflare-account-migration.md) records the account cutover and rollback procedure.

Before any remote command, run `npx wrangler whoami` and confirm access to the YATB account.

Google OAuth lives in Google Cloud project `glendy` (`glendy-514522`), owned by `thomas@yorby.ai`:

- The consent screen "Glendy" is External and in **Testing** mode.
- The only test user is `thomas@yorby.ai`. Publish the app under Google Auth Platform > Audience before launch, otherwise other Google accounts are refused.
- OAuth client "Glendy web" allows the origins `https://glendy.ai`, `http://localhost:3000` and `https://glendy.dohyun.workers.dev` (unused), with `/api/auth/callback/google` redirects on each.
- Google shows a client secret only once, at creation. It is stored in Infisical (`dev` and `prod`). If it is lost, add a new secret to the client in the console and update Infisical.

## Local development

Requirements: Node 22+, npm, and the Infisical CLI. Environment variables live in Infisical. [docs/dev-setup.md](docs/dev-setup.md) covers installing the CLI, logging in, debugging with prod keys, and adding a new key.

```sh
npm install
infisical login                       # use an account with access to YATB → Glendy
npm run env:pull                      # writes .dev.vars from Infisical dev
npm run db:migrate:local              # creates the local D1 database under .wrangler/
npm run fake:tiktok                   # fake TikTok on :3101, for connecting accounts locally
npm run fake:meta                     # fake Meta (Instagram and Facebook Pages) on :3102
npm run dev                           # http://localhost:3000
```

Without Infisical access, copy `.dev.vars.example` to `.dev.vars` and set `BETTER_AUTH_SECRET` (`openssl rand -base64 32`). Model calls go to the real AI Gateway with `AI_GATEWAY_TOKEN` (`env:pull` fills it, with or without `GLENDY_LOCAL_BINDINGS=1`) and spend money. To use the fake instead, run `npm run fake:ai` and set `AI_GATEWAY_BASE_URL=http://localhost:3104`.

Local dev needs no Cloudflare login:

- D1 and Rate Limiting run as local simulations.
- The `EMAIL` binding is simulated. Each email prints to the dev server log with its subject, which contains the code (for example `Subject: Verify your email: 123456`).
- Infisical `dev` and `.dev.vars.example` hold Cloudflare's public Turnstile test keys, which always pass. The widget shows a "for testing only" banner.
- Google sign-in is hidden while `GOOGLE_CLIENT_ID` is empty. Infisical `dev` holds the real client, which works against `localhost:3000` for the test users.
- Local D1 state is keyed by `database_id`. After pulling a change to it, run `npm run db:migrate:local` again.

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

Values live in Infisical. See [docs/dev-setup.md](docs/dev-setup.md).

| Name | Required | Purpose |
| --- | --- | --- |
| `DB` | Binding | D1 database `glendy` |
| `EMAIL` | Binding | Email Service sender |
| `AUTH_LIMITER`, `OTP_LIMITER` | Binding | Rate limits (30 auth POSTs and 5 code sends per minute, per IP and path) |
| `MEDIA` | Binding | R2 bucket `glendy-media`: Glendy's copies of post covers, at `accounts/{accountId}/posts/{postId}/cover`, and files uploaded to publish, at `brands/{brandId}/media/{mediaId}`. The bucket is private: platforms that fetch media get an hour-long signed URL (`/api/media/{id}/file`). The one exception is the marketing site's files under `site/`, such as the founder photo at `site/founder/thomas.jpg`, which `/site/{key}` serves to anyone. They are not in the repo. For local dev, copy one from the real bucket with `wrangler r2 object get glendy-media/site/founder/thomas.jpg --remote --file thomas.jpg`, then `wrangler r2 object put glendy-media/site/founder/thomas.jpg --file thomas.jpg --content-type image/jpeg --local`. |
| `MEDIA_UPLOAD_LIMITER` | Binding | Rate limit on `request_media_upload`: 20 calls per minute per user, each up to 20 files and 5 video URLs |
| `ACCOUNT_SYNC` | Binding | Workflow `glendy-account-sync`: imports an account's profile, posts and metrics after it connects |
| `PUBLISH` | Binding | Workflow `glendy-publish`: posts one `publish_job` to its platform and records each status |
| `VIDEO_IMPORT` | Binding | Workflow `glendy-video-import`: downloads one video an agent gave by public URL into `MEDIA` (`src/server/publish/import-video.ts`) |
| `REPLY` | Binding | Workflow `glendy-reply`: what one matched Instagram comment gets (a public reply, a private message), each send at most once. See [docs/design/auto-replies.md](docs/design/auto-replies.md). |
| Cron `*/5 * * * *` | Trigger | `scheduled` in `src/server.ts`: `recoverReplies` prunes reply activity past 30 days, settles sends lost mid-call and restarts lost Workflow starts. |
| Cron `0 13,18,23 * * *` | Trigger | `scheduled` in `src/server.ts`: `syncConnectedAccounts` starts `ACCOUNT_SYNC` for every active account with View posts (8 AM, 1 PM and 6 PM EST). The `account_sync` table is the ledger: an account with a running row joins it, and one with a row from the last 5 minutes is skipped, so the cron, the Refresh posts button and the `sync_posts` MCP tool can't pile up. A row running over an hour is marked failed (`stale`). |
| `BETTER_AUTH_SECRET` | Yes | Signs sessions and tokens. `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | Yes | Public origin, such as `https://glendy.example.com` |
| `EMAIL_FROM` | Yes | Sender address on a domain onboarded to Email Service |
| `TURNSTILE_SITE_KEY` | Yes | Turnstile widget site key (public) |
| `TURNSTILE_SECRET_KEY` | Yes | Turnstile secret key |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Yes | Google OAuth client. An empty value hides the Google button. They must stay in `secrets.required`: Wrangler only passes declared names from `.dev.vars` to the Worker. |
| `META_WEBHOOK_VERIFY_TOKEN` | Before the webhook or auto replies go on | The verify token typed into the Meta app's Instagram webhook (callback `https://glendy.ai/api/webhooks/instagram`). `GET /api/webhooks/instagram` echoes Meta's challenge only when it matches, and answers 403 while it is unset. Deliveries are verified with `META_APP_SECRET` (`x-hub-signature-256`). Optional, so it is not in `secrets.required` and a deploy never waits for it; `vite.config.ts` declares it for local dev only, so `.dev.vars` still reaches the local Worker. Add it to Infisical dev and prod and `npm run env:push:prod` before the Meta webhook is pointed at production or `COMMENT_AUTO_REPLY_ENABLED` is turned on. It never blocks a merge. Any value locally. |
| `META_APP_ID`, `META_APP_SECRET` | Yes | The Glendy Meta app. Instagram accounts and Facebook Pages connect through its Facebook Login for Business (Instagram API with Unified Login). Locally they can be any value: the fake server accepts them. |
| `TOKEN_ENCRYPTION_KEY` | Yes | Seals social-account OAuth tokens in D1 (AES-256-GCM). `openssl rand -base64 32`. Changing it without rotation makes every stored token unreadable. |
| `SLACK_BOT_TOKEN`, `SLACK_ALERTS_CHANNEL_ID` | No | `SLACK_BOT_TOKEN` is the bot token (`xoxb-…`) of the internal Slack app, the glendy internal support agent (`src/server/slack.ts`, `chat.postMessage`). Today it posts the weekly external agent call alerts (`src/server/billing/weekly-usage.ts`): one each time a brand reaches a multiple of 100,000 calls in a Monday–Sunday UTC week, and one escalation past 1,000,000, to the channel `SLACK_ALERTS_CHANNEL_ID` (`C0CU8GFTRV4`, #glendy-alerts, in production). Either one empty sends nothing. Setup: create a Slack app in the YATB workspace, add the bot scope `chat:write`, install it, invite the bot to #glendy-alerts, put the token and the channel id in Infisical `prod`, and run `npm run env:push:prod`. Both are optional Worker secrets, so they are not in `secrets.required` (a var of the same name would fail the deploy); `vite.config.ts` declares them for local dev only. The token is never logged. |
| `TOKEN_ENCRYPTION_KEY_PREVIOUS` | Only while rotating | The old key, so tokens sealed with it still open. Every refresh re-seals with the current key. Remove it once no token uses the old key. Not in `secrets.required`: add it to Infisical `prod` for the rotation and push it. |
| `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | Yes | The TikTok app (Login Kit and Display API). An empty key hides the TikTok card. Locally they can be any value: the fake server accepts them. |
| `TIKTOK_PUBLISH_ENABLED` | `vars` | Enables requesting `video.publish` for Direct Post. The active client must have that scope. Verify the media domain before publishing. |
| `TIKTOK_DIRECT_POST_AUDITED` | `vars` | Defaults to `"false"` while the Direct Post audit is pending. While not `"true"`, glendy refuses every TikTok post with `pending_review` (connect and sync still work); set `"true"` after the active app passes audit, when using the local fake, or for live posting tests. See [TikTok review](docs/app-review/tiktok.md). |
| `TIKTOK_AUTH_ORIGIN`, `TIKTOK_API_ORIGIN` | `vars` | TikTok's origins, set in `wrangler.jsonc`. `.dev.vars` overrides them to `http://localhost:3101` for the fake TikTok server, because TikTok only redirects to registered https URLs. |
| `AI_GATEWAY_ID`, `AI_GATEWAY_ACCOUNT_ID`, `AI_GATEWAY_BASE_URL` | `vars` | The Cloudflare AI Gateway, set in `wrangler.jsonc`. The Worker calls `https://gateway.ai.cloudflare.com/v1/<account>/<id>/<provider>`. `AI_GATEWAY_BASE_URL` replaces that prefix and stays empty except for the fake AI server in `verify:flow`. |
| `META_AUTH_ORIGIN`, `META_GRAPH_ORIGIN`, `META_INSTAGRAM_CONFIG_ID`, `META_PAGES_CONFIG_ID` | `vars` | Meta's origins and the two login configurations, set in `wrangler.jsonc`. `.dev.vars` overrides them to the fake Meta server on `http://localhost:3102`. |
| `META_INSTAGRAM_VIEW_CONFIG_ID`, `META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID`, `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` | `vars` | One Instagram login configuration per selection in the connect picker (`META_INSTAGRAM_CONFIG_ID` is view and publish). An empty value makes that selection unavailable. The comment configurations are offered to users enabled by `comment-auto-reply`. See [docs/app-review/meta.md](docs/app-review/meta.md). |
| `COMMENT_AUTO_REPLY_ENABLED` | `vars` | `"true"` enables auto-replies for local development and the end-to-end tests. The production default is `"false"`, so signed-in access follows the PostHog flag. |
| `GLENDY_AGENT_ENABLED` | `vars` | `"true"` turns on Glendy's built-in agent: the first draft at Convert, the editor chat and the hosted AI MCP tools. It stays off while `BILLING_ENABLED` is `"true"`. `"false"` in `wrangler.jsonc`: Convert opens a sheet with a ready prompt for the creator's own agent (Claude, ChatGPT, Cursor, Claude Code, Codex), and the editor has no chat. `.dev.vars.example` sets it to `"true"` for `verify:flow`. |
| `BILLING_ENABLED` | `vars` | `"true"` meters external agent (MCP) calls, 100 free per user each UTC week or a brand's $20/month per 1M calls plan, and shows Billing in the sidebar (`src/server/billing/`). `"false"` in `wrangler.jsonc` and for self-hosted builds: MCP calls are unlimited and `/billing` doesn't exist. Locally, `BILLING_ENABLED=true npm run dev` turns it on (`vite.config.ts`). |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Yes | The Stripe secret or restricted key (`sk_`/`rk_` plus `test_` or `live_`) and the signing secret of the webhook endpoint `https://glendy.ai/api/webhooks/stripe`. The key's mode fixes the mode every Stripe object must carry: a missing or malformed key fails closed, and a session, subscription or event of the other mode is refused, so test and live never mix. The endpoint (one per mode, each with its own signing secret) subscribes to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed`. The Customer Portal is the only way to manage a call plan after Checkout. Save its default configuration once per mode: quantity 1 to 1,000 on the call plan price only (no price switching) with proration `always_invoice`, decreases scheduled at period end, cancel at period end with a reason, payment method, invoice history, and customer name, email, address and tax ID. Infisical prod holds the live account's; Infisical dev holds the Glendy Stripe sandbox's `sk_test_` key and the secret of its webhook to `https://dev.glendy.ai/api/webhooks/stripe`. Local dev uses the sandbox. |
| `STRIPE_CALL_PLAN_PRICE_ID` | No | The `price_…` ID of the call plan: $20 USD, monthly recurring, per unit (quantity N is N × 1M calls a month), in the same Stripe mode as `STRIPE_SECRET_KEY`. Checkout uses it and the webhook accepts only subscriptions on it. Unset or malformed, Subscribe answers `plan_unavailable` and no Stripe call is made. An optional Worker secret, so it is not in `secrets.required` (a required name without a Worker secret fails the deploy); `vite.config.ts` declares it for local dev only. |

### Upload a local image over MCP

An agent with a file on its own disk uploads it in three steps, and the file never passes through the MCP:

1. `request_media_upload` with each file's path, type and exact size returns one signed PUT URL per file (15 minutes), the headers the PUT must send, and the `curl` command for the first file.
2. PUT the file to its URL:

   ```sh
   curl -sS -f -X PUT -H 'content-type: image/jpeg' -H 'content-length: 428762' --upload-file '/Users/me/photo.jpg' '<uploadUrl>'
   ```

3. `finalize_media_upload` with the `uploadTokens` checks each file's real bytes, adds it to the brand's Uploads and returns an `uploadId` for a `create_frame` photo layer's `photoId`. Finalizing again returns the same `uploadId`.

Each URL takes only its file's declared content type and exact size, and only until the file is finalized. The URL's signature is the only credential, so this needs no Cloudflare API token. The board chat has no local disk, so only MCP clients get these two tools (`MCP_ONLY_TOOLS` in `src/server/mcp/tools.ts`). `npm run verify:mcp-local-uploads` runs the flow against a local Worker.

### Upload and post a video over MCP

The same two tools take an MP4 or MOV up to 1 GiB, from the agent's disk or from a public URL. A local file goes up in 25 MiB parts:

1. `request_media_upload` returns the video's `uploadCommand`, one shell line that sends every part with `curl`. A client without a shell PUTs each `partBytes` slice to `partUrl`, with `{partNumber}` counted from 1. The URL works for 6 hours, and a part can be sent again.
2. `finalize_media_upload` joins the parts, reads the video with ffmpeg and returns a `mediaId` with its length and size. If parts are missing, it names them in `missingParts`.
3. `list_post_targets` with `mediaIds` says which accounts can take it, and `schedule_post` with `mediaIds` posts it now, or later at `scheduledAt`. A Reel's `cover` can be a frame of the video, or a picture in Uploads by its `uploadId`.

For a video at a public URL, give `request_media_upload` its `videoUrls` (up to 5) in place of `files`. Nothing is sent: a Workflow downloads each file straight into R2, 8 MiB at a time. `finalize_media_upload` waits up to 20 seconds for the download, and answers `in_progress` when it needs another call. The link must be public HTTPS and lead to the file itself, not to a page that plays it. The guard is the one `upload_media` uses for images (`src/server/remote-file.ts`), and it runs again on every redirect.

`npm run verify:mcp-video` runs both flows against a local Worker, the ffmpeg container and fake platforms. It needs Docker, and the internet for the public video.

## PostHog

Copy `.env.example` to `.env.local` and set `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN` and `VITE_PUBLIC_POSTHOG_HOST` to the public SDK values for your PostHog project. Set the same names in **Workers Builds** for production. Vite reads them at build time. The SDKs stay idle when either value is empty.

The Worker uses the same public project token to ask PostHog to evaluate flags remotely. This setup requires no PostHog runtime secret. `log` in `src/server/log.ts` writes structured entries to Cloudflare Workers Logs and, with that token, to PostHog Logs.

The browser captures pageviews, page leaves, Web Vitals, exceptions, and the sign-up and welcome story events. The Worker captures account creation, each saved onboarding step, connected, lost and disconnected accounts, how each post and auto-reply ended, approved AI apps, and exceptions. Signed-in analytics use the Glendy user ID. See [the onboarding funnel](docs/onboarding-funnel.md) for its events.

Register every application flag in `src/lib/feature-flags.ts` and import it where it is checked. Define PostHog rollout conditions in PostHog. Use `useFeatureFlagEnabled` for boolean flags and `useFeatureFlagVariantKey` for experiment variants from `@posthog/react`. Keep the existing experience as the fallback while a flag loads or when it is off. Use the experiment flag where the user sees the variant so PostHog records the exposure there.

The server evaluates `comment-auto-reply` against `glendy_user_id`. The flag currently grants access to the Meta App Review account. See [the auto-replies flag behavior](docs/design/auto-replies.md#flag).

### Error Tracking

`captureServerException` in `src/server/posthog.ts` sends an unexpected Worker failure to PostHog once, after the response. The `source` property says where it was caught: `server_function`, `worker` (a page or API route), `cron`, `workflow`, `durable_object` or `mcp_tool`. A report has the error names and stack frames, never the message, because database and provider messages can contain tokens or personal data. Workers Logs keep the message.

- A Workflow step is reported when it runs out of retries, not on each attempt. Export every Workflow through `trackWorkflow` in `src/server.ts`.
- Throw an `ExpectedError` (`src/server/expected-error.ts`), or a class that extends it, for a failure that is not ours to fix, such as a deleted post, a refusal by a platform or an expired login. It is not reported. A refused AI Gateway or Apify token, a request the AI provider rejects, or an AI or Apify outage that outlasts a step's retries is reported.

### Source maps

`npm run build` uploads the browser's and the Worker's source maps to PostHog, so stack traces show the original files. The upload needs two build variables:

| Name | Value |
| --- | --- |
| `HOG_PERSONAL_API_KEY` | An API key of the PostHog [service account](https://us.posthog.com/settings/organization-service-accounts) "Glendy builds", from the **Source map upload** preset (scope `error_tracking:write`) and limited to the Glendy project. The upload tool fixes the name; a personal key also works, but it stops when its owner leaves the organization. Store it as a secret. |
| `HOG_PROJECT_ID` | The PostHog project ID. |

For production, set both in the Cloudflare dashboard: the `glendy` Worker > **Settings** > **Build** > **Build variables and secrets**. They are not Worker runtime secrets, so Infisical `prod` keeps them in the `/build` folder, which `npm run env:push:prod` does not read. To change one, edit it in both places. For PostHog EU or a self-hosted PostHog, also set `HOG_HOST`.

When either variable is missing, the build prints a warning, uploads nothing and passes. A failed upload does not fail the build either. The browser's maps are deleted after the upload, or after it fails, so the site never serves them. If one cannot be deleted, the build fails. The Worker's maps stay in `dist/server`, which is not public, for `wrangler deploy`.

### Privacy

`src/lib/posthog.ts` cuts the query and fragment from every URL before it is sent, because they can hold tokens. UTM tags and the referring domain are separate properties, so PostHog Web Analytics can still attribute a visit. The cost is that a report can't tell apart two pages that differ only by query. Web Vitals are sent without the element selectors and resource URLs that explain a slow page.

## Cloudflare Web Analytics

Optional. In the Cloudflare dashboard, open **Web Analytics**, choose your site's **Manage site**, and copy the `token` from its JS snippet. Set it as `VITE_PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN` where you set the PostHog values, and for production also in Infisical `prod` `/build`. It is public, and Vite reads it at build time. Left empty, no beacon is in the build.

The beacon loads only on `siteConfig.url` (`src/lib/site.ts`), never on localhost or the dev tunnel, and not on the pages rendered for exports. Cloudflare's automatic injection can stay on: the beacon stops itself when a page has a second copy.

## Deployments

The [`glendy` production Worker](https://dash.cloudflare.com/2a59d9e0842dc0b3d920f591fe82702c/workers/services/view/glendy/production/settings#builds) serves [glendy.ai](https://glendy.ai). The custom domain is declared in `wrangler.jsonc` under `routes`. The `workers.dev` and preview URLs are off, because sign-in only accepts the `BETTER_AUTH_URL` origin. `www.glendy.ai` redirects to the apex.

Pushes to `main` in [YATB-Labs/glendy](https://github.com/YATB-Labs/glendy) trigger a production build through [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/). The Worker uses the settings below.

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Build command | `npm run check` (typecheck, lint, unit tests, production build; a failure stops the deploy) |
| Deploy command | `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy` |
| Preview builds | Off (previews would need their own secrets and database) |
| Node | 22, from `.node-version` |

**Adding a migration.** Change `src/server/db/schema.ts`, run `npm run db:generate`, commit the new file under `drizzle/`, and merge. The next build applies it to the remote D1 database before the new code goes live. Migrations must be backward compatible: the old code serves traffic until the deploy step finishes.

**Never rebuild a referenced table.** To change a CHECK or a column type, drizzle-kit rebuilds the table (copy, `DROP TABLE`, rename). On D1 the drop cascade-deletes every row that references it, and the migration still reports success. `npm run check:migrations` (part of `npm run check`) fails on any such migration. Add a column and backfill it instead. Enumerations use lookup tables rather than CHECKs for the same reason: adding a value is an `INSERT`.

**Secrets.** Infisical `prod` is the source of truth for the Worker's secrets. Deploys never delete secrets, so each merge reuses the secrets already on the Worker. To change one, edit it in Infisical `prod` and run `npm run env:push:prod` (try `-- --dry-run` first). It takes effect immediately without a rebuild. Don't use `wrangler secret put`: the value would then exist only on the Worker. `npm run env:check` reports drift between Infisical, `.dev.vars.example`, `secrets.required` and the Worker. Production uses:

- `BETTER_AUTH_URL=https://glendy.ai`
- `EMAIL_FROM=no-reply@glendy.ai`
- `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` must be the paired widget values for the active account.
- The Google client ID and secret.
- Its own `BETTER_AUTH_SECRET`, separate from the local one.
- Its own `TOKEN_ENCRYPTION_KEY`, separate from the local one. Set it before the first deploy that requires it.
- `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET` from Glendy's TikTok app. TikTok must have `https://glendy.ai/api/auth/tiktok/callback` registered as a redirect URI.

**Google sign-in for everyone.** The OAuth app is still in Testing mode. Publish it under Google Auth Platform > Audience.

## How routing works

`src/lib/access.ts` is the single source of truth for who may enter which area. Each guarded route calls `guard(area)` in `beforeLoad`, which loads the viewer on the server and redirects when needed. `src/lib/access.test.ts` covers the full table.

| Viewer | Public (`/`) | Guest-only (`/login`, `/signup`) | `/onboarding` | `/analytics` |
| --- | --- | --- | --- | --- |
| Signed out | Allowed | Allowed | → `/login` | → `/login` |
| Signed in, onboarding not finished | Allowed | → `/onboarding` | Allowed | → `/onboarding` |
| Signed in, onboarding finished | Allowed | → `/analytics` | → `/analytics` | Allowed |

After any successful sign-in, the client navigates to `/analytics`, and the guard sends new users on to `/onboarding`. A session whose email is not verified counts as signed out.

Existing users can sign in on `/login` in production. New users can sign up under `vite dev` only, and `/signup` redirects to the landing page in production. Both switches live in `src/lib/feature-flags.ts`.

Onboarding has three steps: `/onboarding/you`, `/onboarding/brand` and `/onboarding/connect`. The current step is derived from D1 on every request (`deriveStep` in `src/lib/access.ts`): no profile row means `you`, no brand means `brand`, and otherwise `connect`. `/onboarding` redirects to the welcome story at `/onboarding/welcome` ([docs/onboarding-story.md](docs/onboarding-story.md)) until About you is saved, and to the current step after that. Earlier steps stay open for Back, and later steps redirect to the current one.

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
- Onboarding steps and options: `src/routes/onboarding/`, with their server functions in `src/server/onboarding.ts`. Answers live in the `profile` and `brand` tables in `src/server/db/schema.ts`. After a schema change, run `npm run db:generate` and then `npm run db:migrate:local`.
- Auth methods and policies: `src/server/auth.ts`.
- Comment auto-replies: operations in `src/server/replies/`, the matcher and rule limits in `src/lib/replies.ts`, the pages under `src/routes/_app/replies.*`. Design: [docs/design/auto-replies.md](docs/design/auto-replies.md). Meta setup, App Review and go-live: [docs/app-review/meta.md](docs/app-review/meta.md#comment-auto-replies).
