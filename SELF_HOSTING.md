# Self-hosting Glendy

Glendy runs on one Cloudflare account, as one Worker. This guide takes you from a clone to a deployment on your own domain. Handing the job to a coding agent? Point it at [Instructions for coding agents](#instructions-for-coding-agents).

- [What you need](#what-you-need)
- [1. Run it locally](#1-run-it-locally)
- [2. Deploy the core app](#2-deploy-the-core-app)
- [3. Turn on integrations](#3-turn-on-integrations)
- [4. Check the deployment](#4-check-the-deployment)
- [5. Update and operate](#5-update-and-operate)
- [Make it yours](#make-it-yours)
- [Reference: Cloudflare products](#reference-cloudflare-products)
- [Instructions for coding agents](#instructions-for-coding-agents)

## What you need

| Need | Why |
| --- | --- |
| Node 22 or later, npm, git | Build and deploy. |
| A running Docker engine | `wrangler deploy` builds the ffmpeg container image on your machine. |
| A Cloudflare account on the **Workers Paid** plan | Containers need it. Email Service sends to any recipient only on this plan. |
| A domain in that account | The app's address, and the sender of sign-in codes. |

The core app works with nothing else: sign-up, brands, styles, uploads, and the carousel editor and MCP server. Each integration below adds one thing and is optional.

Settings live in two places. Never mix them up:

| What | Where | Template |
| --- | --- | --- |
| Which account, database, domain and company this deployment is. Not secret. | `.env.production.local`, read when you build | [.env.example](.env.example) |
| Secrets | The Worker, sent from `.prod.vars` with Wrangler | [Step 2.5](#25-write-the-secrets) |

Git ignores both files. `.dev.vars` is a third file, for local development only.

## 1. Run it locally

Local development uses fake TikTok, Meta, YouTube, Apify and AI servers. It needs no accounts and spends no money.

```sh
git clone <your fork> glendy && cd glendy
npm ci
GLENDY_LOCAL_BINDINGS=1 npm run run-glendy
```

`run-glendy` writes a `.dev.vars` with fake values if you have none, creates the local database, starts the fake servers and then the app. Open the address it prints and sign up at `/signup`. The sign-in code is in the terminal, in the line that starts with `Subject:`.

Two products have no local version: Workers AI (transcripts) and Vectorize (upload search). `GLENDY_LOCAL_BINDINGS=1` keeps both off. Without it, local development calls them in the Cloudflare account that Wrangler is signed in to, and that account pays for the usage.

## 2. Deploy the core app

If you skipped step 1, clone the repository and run `npm ci` first.

### 2.1 Sign in to Cloudflare

```sh
npx wrangler login
npx wrangler whoami                         # copy the Account ID
export CLOUDFLARE_ACCOUNT_ID=<account id>   # every later command uses it
```

### 2.2 Create the resources

```sh
npx wrangler d1 create glendy-db            # copy the database_id
npx wrangler r2 bucket create glendy-media
npx wrangler r2 bucket create glendy-blog-media
npx wrangler r2 bucket lifecycle add glendy-media expire-staging staging/ --expire-days 1
npx wrangler vectorize create glendy-brand-assets --dimensions=1024 --metric=cosine
```

There is no command for the KV namespace: the first deploy makes it. In a terminal, Wrangler then writes its ID into `wrangler.jsonc`, so discard that edit with `git checkout wrangler.jsonc`. Later deploys find the namespace by themselves. If your deploy token can't edit Workers KV Storage, make the namespace yourself with `npx wrangler kv namespace create glendy-open-metrics` and set `KV_NAMESPACE_ID` in the next file to the ID it prints.

If Wrangler offers to add a resource to your config, answer no. `wrangler.jsonc` already has the bindings, and your database ID goes in the next file. Keep the names as they are, because `wrangler.jsonc` refers to them.

Both buckets stay private. The Worker serves files itself, with signed URLs where a platform needs one, so R2 needs no public access, CORS rule or API key.

### 2.3 Describe the deployment

```sh
cp .env.example .env.production.local
```

Fill in the five values under "Required". Every key in the file must stay there, but the ones under "Required, but may be empty" can be blank. The build stops and names anything missing, so a half-filled file never deploys.

`VITE_PUBLIC_SITE_URL` is an origin such as `https://glendy.example.com`. The deploy creates its DNS record and certificate, so the hostname must not have a DNS record already.

### 2.4 Set up email and Turnstile

Sign-in codes go out through Cloudflare Email Service. Turn sending on for the domain of your sender address, then check that its DNS records are in place:

```sh
npx wrangler email sending enable example.com
npx wrangler email sending dns get example.com
```

Turnstile protects the sign-in forms. This prints a site key and a secret key:

```sh
npx wrangler turnstile widget create glendy --domain glendy.example.com --mode managed
```

If your Wrangler version lacks either command, both are in the Cloudflare dashboard, under **Email Service** and **Turnstile**.

### 2.5 Write the secrets

These six are required. The first two commands generate values:

```sh
umask 077
cat > .prod.vars <<EOF
BETTER_AUTH_SECRET="$(openssl rand -base64 32)"
TOKEN_ENCRYPTION_KEY="$(openssl rand -base64 32)"
BETTER_AUTH_URL="https://glendy.example.com"
EMAIL_FROM="no-reply@example.com"
TURNSTILE_SITE_KEY=""
TURNSTILE_SECRET_KEY=""
EOF
```

Fill in the rest by hand.

- `BETTER_AUTH_URL` must equal `VITE_PUBLIC_SITE_URL`. Sign-in accepts no other origin.
- `EMAIL_FROM` must be on the domain from step 2.4.
- Never copy values from `.dev.vars` or `.dev.vars.example`. They hold test keys that let bots through, and addresses on `localhost`.
- Store `TOKEN_ENCRYPTION_KEY` in a password manager. Without it, every connected account has to connect again.

### 2.6 Deploy

```sh
npm run deploy -- --secrets-file .prod.vars
npm run starters:r2 -- --remote
rm .prod.vars
```

The first command builds, applies the database migrations and deploys the Worker with its secrets. The first deploy also uploads the container image, which takes a few minutes. The second downloads the starter styles' slides and the landing page's carousel images, which are not in git, and puts them in your bucket. Until it runs, they show no images.

For later deploys, run `npm run deploy`. Secrets stay on the Worker. When an update changes the starter slides in `src/server/styles/starter-catalog.ts` or the landing images in `src/lib/landing-yatb/r2-files.json`, run `npm run starters:r2 -- --remote` **before** deploying so the new files are available when the database migration runs. Keep the old files for customized styles.

### 2.7 Create your account, then close sign-up

Open `/signup` on your site and create your account. Until you close sign-up, anyone who finds the site can do the same. To close it, set `VITE_PUBLIC_SIGN_UP_ENABLED=false` in `.env.production.local` and run `npm run deploy` again. Existing accounts still sign in.

## 3. Turn on integrations

Each integration has secrets, values in `.env.production.local`, or both.

```sh
npx wrangler secret put NAME --name glendy   # one secret; takes effect at once
npm run deploy                               # after a change to .env.production.local
```

`<origin>` below is your `VITE_PUBLIC_SITE_URL`. Register callback addresses exactly as written, with no trailing slash.

### Google sign-in

1. In Google Cloud, open **Google Auth Platform** and create a **Web application** client.
2. Add the JavaScript origin `<origin>` and the redirect URI `<origin>/api/auth/callback/google`.
3. Set the secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
4. Under **Audience**, publish the app. In Testing mode, only listed test users can sign in.

Without them, the Google button is hidden.

### YouTube

Creators connect a YouTube channel to see its videos and their views, likes, comments and shares on the Accounts page, and to post Shorts from the calendar. It uses the client from [Google sign-in](#google-sign-in), in the same Google Cloud project.

1. Under **APIs & Services**, enable **YouTube Data API v3** and **YouTube Analytics API**.
2. Add the redirect URI `<origin>/api/auth/youtube/callback` to the client.
3. Under **Data Access**, add the scopes `https://www.googleapis.com/auth/youtube.readonly`, `https://www.googleapis.com/auth/youtube.upload` and `https://www.googleapis.com/auth/yt-analytics.readonly`. The first two are sensitive scopes, which Google has to verify.
4. Under **Branding**, link your `<origin>/privacy` and `<origin>/terms`. Then submit the app for verification. Until Google verifies it, people see an "unverified app" warning, and only 100 of them can connect. In Testing mode, a connection also stops working after 7 days.
5. Set `YOUTUBE_CONNECT_ENABLED=true` in `.env.production.local` and deploy. This offers YouTube to every user. To choose users instead, leave it out and create the PostHog flag `youtube-connect`, released by the person property `email` or `glendy_user_id`. Any earlier, and Google refuses the connection.

All channels share the project's quota of 10,000 units a day. A sync costs 2 units for each 50 videos and 2 more, runs three times a day, and stops at a channel's newest 500 videos. Uploads have a separate quota, by default 100 a day for the whole project. Asking for more quota starts an audit by YouTube.

YouTube's policies set how Glendy keeps this data. Disconnecting a channel deletes its data, and the job at midnight UTC deletes a video or channel before it goes 30 days without a refresh. A YouTube video can't be converted to a carousel, because YouTube forbids downloading it.

Google's rules for apps with an MCP server want a person to approve each upload. So a Short goes out only when the creator posts or schedules it in the app: an agent gets `creator_must_post`.

### TikTok

1. Create an app at [developers.tiktok.com](https://developers.tiktok.com) and add **Login Kit**. For posting, also add **Content Posting API** with **Direct Post**.
2. Register the redirect URI `<origin>/api/auth/tiktok/callback`.
3. Request the scopes `user.info.basic`, `user.info.profile`, `user.info.stats` and `video.list`. For posting, also request `video.publish`.
4. For posting, verify your domain under the app's **URL properties**. TikTok downloads each file from your site and refuses a domain you haven't verified.
5. Set the secrets `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`.

| Value in `.env.production.local` | Set it to `true` |
| --- | --- |
| `TIKTOK_PUBLISH_ENABLED` | When the app has `video.publish`. Any earlier, and TikTok refuses every connection. |
| `TIKTOK_DIRECT_POST_AUDITED` | When TikTok has passed your app's Direct Post audit. Until then Glendy refuses TikTok posts with `pending_review`. Connecting and importing still work. |

A **sandbox** app connects only the target users you list, with its own key and secret. Use it to test before review. [docs/app-review/tiktok.md](docs/app-review/tiktok.md) covers the review and the audit.

### Instagram and Facebook

1. Create a Business app at [developers.facebook.com](https://developers.facebook.com) and add **Facebook Login for Business** and the Instagram API.
2. Add both redirect URIs: `<origin>/api/auth/instagram/callback` and `<origin>/api/auth/facebook/callback`.
3. Set the secrets `META_APP_ID` and `META_APP_SECRET`.
4. Create a login configuration for each choice you want to offer, with a **system-user access token** that never expires. Put its ID in `.env.production.local`. An empty ID turns that choice off.

| Value | Choice | Permissions |
| --- | --- | --- |
| `META_INSTAGRAM_VIEW_CONFIG_ID` | View posts | `instagram_basic`, `instagram_manage_insights` |
| `META_INSTAGRAM_CONFIG_ID` | View and publish | The two above, `instagram_content_publish` |
| `META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID` | View and manage comments | The first two, `instagram_manage_comments`, `instagram_manage_messages` |
| `META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID` | All three | All five |
| `META_PAGES_CONFIG_ID` | Facebook Pages | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management` |

Until Meta approves the permissions in App Review, only people with a role on your app can connect. See [docs/app-review/meta.md](docs/app-review/meta.md).

**Comment auto-replies** need more:

1. Set the secret `META_WEBHOOK_VERIFY_TOKEN` to a random string.
2. In the Meta app, under **Webhooks**, choose the **Instagram** object. Set the callback `<origin>/api/webhooks/instagram` and that verify token. Subscribe to `comments`, `messages` and `messaging_postbacks`.
3. Set `COMMENT_AUTO_REPLY_ENABLED=true` in `.env.production.local`. This turns them on for every user. To choose users instead, leave it out and create the PostHog flag `comment-auto-reply`.

### Turn videos into carousels

| Secret | Get it from | Without it |
| --- | --- | --- |
| `APIFY_API_TOKEN` | [apify.com](https://apify.com), under Settings, API & Integrations | A post's video can't be fetched, so Convert fails. |
| `AI_GATEWAY_TOKEN` | Your AI Gateway, below | Glendy can't describe uploads, draft captions or edit photos. |

1. In the Cloudflare dashboard, open **AI Gateway** and create a gateway named `glendy`. For another name, set `AI_GATEWAY_ID`.
2. Turn on **Authenticated Gateway** and create a token that may run it. That is `AI_GATEWAY_TOKEN`.
3. Pay for the models. Add credits for Unified Billing, which covers everything Glendy calls. Your own Anthropic key, stored in the gateway, covers the text model but not photo editing.

Transcripts run on Workers AI and need no key. Upload search needs the gateway and its token.

Your own agent (Claude, ChatGPT, Cursor and others) designs carousels through the MCP server at `<origin>/api/mcp`, and its own subscription pays for it. Glendy no longer has a built-in agent: `GLENDY_AGENT_ENABLED` does nothing, so remove it from your deployment if you set it. A deployment from before the removal keeps the agent's four Workflows until you delete them, with `npx wrangler workflows delete <name>` for `glendy-carousel`, `glendy-carousel-ask`, `glendy-take-request` and `glendy-take`.

**These services bill you per use, and Glendy sets no budget.** Set a spend limit in Apify and in AI Gateway before you open sign-up to others.

### Billing with Stripe

Leave this off to run Glendy for yourself or your team: with `BILLING_ENABLED` at its default of `false`, nothing is metered and `/billing` doesn't exist. To charge your own users, add `--var BILLING_ENABLED:true` to every deploy (`npm run deploy -- --var BILLING_ENABLED:true`) and:

1. Create a price of $20 USD, monthly, per unit. Set the secret `STRIPE_CALL_PLAN_PRICE_ID` to its ID. A brand pays it for each of its members, and everyone in it has unlimited MCP calls. If you use comment auto-replies, you can also sell removing their watermark: create a second product with a price of $20 USD, monthly, and set the optional secret `STRIPE_AUTO_REPLY_ADDON_PRICE_ID`.
2. Create a webhook to `<origin>/api/webhooks/stripe` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed`.
3. Set the secrets `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. All of them must be from the same mode, test or live.
4. Save the Customer Portal's default configuration in Stripe. The README's environment table lists its settings.
5. Set up the [AI Gateway](#turn-videos-into-carousels) with Unified Billing credits, and check that it can run `openai/gpt-image-2.6-sunburst`, `openai/gpt-image-2.6-flare` and `google/nano-banana-3`.

Did you sell plans per 100,000 calls with an earlier version? Their calls are now unlimited, and their quantity stays as it was until you move them to one seat for each member. After you deploy, run `npm run billing:backfill-seats -- --remote` to see what would change. Then set `STRIPE_SECRET_KEY` and `STRIPE_CALL_PLAN_PRICE_ID` in your shell and add `--apply`, and `--live` for a live key. The next renewal bills the new quantity, so tell those customers first. Run it again a day later: a Checkout opened before the deploy can still be paid for 24 hours, and it sells the old plan.

Billing also turns on each brand's prepaid wallet on `/billing` and the MCP tool `generate_image`, which spends it. Your gateway credits pay for the images, and each brand pays the cost that the gateway's log records for theirs, with no markup.

These costs stay with you: Cloudflare's 5% fee on Unified Billing credits, Stripe's fee on each top-up, an image that the model made but Glendy couldn't save or price (the wallet is refunded), and any part of a cost above both the hold and the wallet's balance. Set a spend limit on the gateway.

Before you charge users, run `npm run verify:billing-wallet-real` (`docs/verify/billing.md`): it proves that the Worker can read costs from your gateway's log. When it can't, every image fails after you paid for it, so don't let log storage fill up: turn on **Automatic Log Deletion** where the gateway has it. An image also fails when the credits run out, so turn on auto top-up in the gateway's credit settings. A Stripe refund or dispute of a top-up does not change the wallet.

### Analytics and alerts

- **PostHog:** set `VITE_PUBLIC_POSTHOG_PROJECT_TOKEN` and `VITE_PUBLIC_POSTHOG_HOST` in `.env.production.local`. Both are public values. Empty sends nothing. For readable stack traces, also set the two build variables in the README's [Source maps](README.md#source-maps) section.
- **Cloudflare Web Analytics:** set `VITE_PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN` in `.env.production.local`. The README's [Cloudflare Web Analytics](README.md#cloudflare-web-analytics) section says where to find it.
- **Slack:** the secret `SLACK_BOT_TOKEN` with `SLACK_ALERTS_CHANNEL_ID` posts usage alerts, and with `SLACK_BILLING_ALERTS_CHANNEL_ID` posts billing events. Each channel is optional. They matter only with billing on.

### Changelog drafts

Unpublished changelog entries are visible only to this deployment's operators, not to brand owners. Set the optional secret `INTERNAL_ADMIN_EMAILS` to a comma-separated list of their account emails (`npx wrangler secret put INTERNAL_ADMIN_EMAILS`). Leave it empty so nobody can preview drafts. Do not put personal addresses in this repository. Locally the same name goes in `.dev.vars`.

Staff open `/changelog` while signed in to those accounts. Draft images are at `/changelog-draft-media/`, never under `/site/`. See [Changelog](README.md#changelog) for `--draft`, `--release`, and the D1/R2 writes.

### Product update emails

Set the secret `LOOPS_API_KEY` to an API key from [Loops](https://loops.so) (**Settings → API**). The first onboarding step then shows a checked box that offers tips and product updates by email, and adds each person who keeps it checked to your Loops audience, with their email address, name and account ID. Someone who unchecks it is not added. Without the key, the box is hidden and nothing is sent.

Loops sends the emails: write them there, in a workflow that starts on **Contact added**. Name Loops in your privacy policy. An unchecked box may be the only valid consent where your users live, such as in the EU.

At 15:00 UTC on weekdays, the app also sends Loops the event `agent_not_connected` for each person who signed up 2 to 7 days ago, kept the box checked, and never connected an AI agent. To send them a reminder, start a workflow on that event and set its **Trigger frequency** to once, because a person can get the event on several days. Send the email without a delay, and nobody gets it on a weekend.

With `BILLING_ENABLED=true`, the same job sends the event `free_calls_reset` when someone's free weekly MCP calls are available again: from Monday, at most once a week per person, for people who used some the week before, kept the box checked, are subscribed in Loops, and are in a brand without a monthly plan. Someone who signed up before you set `LOOPS_API_KEY` isn't in Loops: import them there, with their account ID as the user ID, to include them. Start a workflow on it and set its **Trigger frequency** to every time. The event has one property, `brandNames`: the names of the person's brands without a plan, separated by commas, because those brands share the free calls. To use it in the email, add it to the event in Loops as a string, and give it a fallback, because Loops doesn't send an email with an empty property. The app doesn't check whether that workflow is running, so an event sent before you start it is not sent again.

### Video projects

`/videos` keeps a video's footage and its finished cuts. It's still being built, so it's off: the page, its sidebar entry and its API answer as if they didn't exist.

- To choose who sees it, create the PostHog flag `video-editing` and release it to users by the person property `glendy_user_id` or `email`. The server sends both with each check, and sends an unverified email as empty.
- To turn it on for every user, set `VIDEO_EDITING_ENABLED` to `true`: `npx wrangler secret put VIDEO_EDITING_ENABLED --name glendy`. For a local run, put `VIDEO_EDITING_ENABLED=true` in `.dev.vars`.

Files go to the `glendy-media` bucket, and footage is large, so check R2's storage prices first.

### Open metrics

A public page at `/open` with your deployment's numbers: sign-ups, paying customers, revenue, MCP calls, posts, carousels, active creators and auto-replies. They count every account, your own too. `GET /api/open` answers the same as JSON.

It's off until you set `VITE_PUBLIC_OPEN_METRICS_SINCE` in `.env.production.local` to your launch day, as `YYYY-MM-DD`. Numbers count full UTC days from then. Only `https://glendy.ai` has a launch day without it (`src/lib/site.ts`).

The first visit, or the job at midnight UTC, fills the page. Cloudflare then answers both URLs from its edge cache, so new numbers can take two hours to show. Without [billing](#billing-with-stripe), MCP calls and paying customers stay 0.

The page has a day, a week, a month, 30 days, 90 days and all time. The week, 30 days and 90 days open once there are that many days of data, and each comparison once the period before is covered too. MCP calls, customers and revenue are compared with the count the job saved on an earlier night, so those comparisons start later on a deployment that turned the page on after its launch.

Each day's counts are saved in D1, and a recount never lowers them. Auto-replies older than 30 days are pruned, so turn the page on within 30 days of the launch day to count them all.

## 4. Check the deployment

Set `SITE=https://glendy.example.com`, then run each check.

| Check | Expect |
| --- | --- |
| `curl -s -o /dev/null -w '%{http_code}\n' $SITE/` | `200` |
| `curl -s $SITE/robots.txt` | Your own domain on the `Sitemap:` line |
| `curl -s $SITE/privacy \| grep -c 'Your Company'` | `1` or more, with your company's name |
| `curl -s -o /dev/null -w '%{http_code}\n' $SITE/api/mcp -X POST` | `401`: the MCP server is up and asks for a sign-in |
| `npx wrangler d1 migrations list DB --remote --config dist/server/wrangler.json` | No migrations to apply |
| `npx wrangler secret list --config dist/server/wrangler.json` | The six required names, and those of your integrations |

Then in a browser:

1. Sign up. The code arrives by email, and the Turnstile widget shows no "testing" banner.
2. Finish onboarding, skipping Connect if you have no platform app yet.
3. Add a photo in Uploads, then reload. It is still there. This proves R2.
4. Create a carousel, add text and export it. The slides download. This proves Workflows and Browser Rendering.
5. If you set up TikTok, Meta or YouTube, connect an account. Its posts appear on the Accounts page within a few minutes.
6. If you set up Apify, convert a video post. A transcript proves Workers AI and the ffmpeg container.
7. Connect your agent to `<origin>/api/mcp` from the MCP page and ask it to list your brands.

When a step fails, run `npx wrangler tail glendy` and repeat it.

| Symptom | Cause |
| --- | --- |
| "Invalid origin" on sign-in | `BETTER_AUTH_URL` isn't exactly the address in the browser. |
| No email | The sender's domain isn't enabled for Email Service, or the account isn't on Workers Paid. |
| `/signup` goes to `/login` | `VITE_PUBLIC_SIGN_UP_ENABLED` was `false` when you built. |
| "TOKEN_ENCRYPTION_KEY must be 32 bytes" | The secret isn't `openssl rand -base64 32` output. |
| The deploy fails on the container | Docker isn't running. |

## 5. Update and operate

**Update:** `git pull && npm ci && npm run deploy`. Migrations run before the new code goes live.

**Deploy on push:** connect the repository under **Workers & Pages → glendy → Settings → Builds**.

| Setting | Value |
| --- | --- |
| Build command | `npm run check` |
| Deploy command | `npx wrangler d1 migrations apply DB --remote --config dist/server/wrangler.json && npx wrangler deploy`. A deployment that [charges its users](#billing-with-stripe) adds `--var BILLING_ENABLED:true` at the end |
| Build variables | Every value in your `.env.production.local` |

The build refuses to deploy while a value is missing.

**Rotate `TOKEN_ENCRYPTION_KEY`:** set the old key as `TOKEN_ENCRYPTION_KEY_PREVIOUS` and the new one as `TOKEN_ENCRYPTION_KEY`. Connected accounts keep working, and each is sealed with the new key when its token next refreshes. Instagram and Facebook tokens never refresh, so reconnect those accounts before you remove the old key.

**Back up:** `npx wrangler d1 export DB --remote --config dist/server/wrangler.json --output backup.sql`. The file holds personal data. D1 Time Travel also restores to any minute of the last 30 days.

**Secrets in Infisical:** optional, for teams. See [docs/dev-setup.md](docs/dev-setup.md).

## Make it yours

The landing page, its prices, its demos and the founder letter are Glendy's own marketing. Before you share your site with others:

- Edit the product name and landing copy in `src/lib/site.ts`.
- Have the Privacy Policy and Terms (`src/routes/privacy.tsx`, `src/routes/terms.tsx`) reviewed. They take your company, contact email and host from `.env.production.local`, but describe Glendy's practices.
- The Support page says that Thomas, Glendy's founder, answers. Leave `VITE_PUBLIC_SUPPORT_EMAIL` and `VITE_PUBLIC_SUPPORT_BOOKING_URL` empty to hide it, or set both and put your own name in `src/i18n/locales/*/support.ts`.
- The changelog starts empty, and the app hides What's new until you publish an entry. See [Changelog](README.md#changelog).
- Upload the founder photo that the landing page shows, or remove it: `npx wrangler r2 object put glendy-media/site/founder/thomas.jpg --file photo.jpg --content-type image/jpeg --remote`.

## Reference: Cloudflare products

Bindings are declared in `wrangler.jsonc`. "Deploy" means `npm run deploy` creates it.

| Product | Used for | Set up by |
| --- | --- | --- |
| Workers, Static Assets | The app | Deploy |
| Custom Domains | The app's address, from `VITE_PUBLIC_SITE_URL` | Deploy |
| D1 (`DB`) | All data, sessions included | Step 2.2. Deploy applies the migrations. |
| R2 (`MEDIA`, `BLOG_MEDIA`) | Uploads, covers, exports, starter slides and blog images | Step 2.2. No CORS, no public access. |
| Vectorize (`ASSET_INDEX`) | Search in Uploads | Step 2.2. No metadata index. |
| Workers AI (`AI`) | Transcripts, and embeddings for upload search | Nothing for transcripts. Upload search needs the [AI Gateway](#turn-videos-into-carousels). |
| AI Gateway | Text and image models | [Dashboard](#turn-videos-into-carousels) |
| Images (`IMAGES`) | Small copies of uploads | Nothing |
| KV (`KV`) | The snapshot of [open metrics](#open-metrics) | Deploy, or `KV_NAMESPACE_ID` for one you made |
| Workers Cache (`SharedPage`) | The edge copy of [open metrics](#open-metrics), and of nothing else | Deploy |
| Workflows (11) | Imports, publishing, conversion, exports, image generation, replies and clean-up after a deleted team | Deploy |
| Durable Objects (`MEDIA_PROCESSOR`, `CAROUSEL_LIVE`) | The container's host, and live editing | Deploy |
| Containers | ffmpeg | Deploy, with Docker running |
| Browser Rendering (`BROWSER`) | Draws exported slides | Nothing |
| Email Service (`EMAIL`) | Sign-in codes and notices | Step 2.4 |
| Turnstile | Bot protection | Step 2.4 |
| Rate Limiting (4 bindings) | Limits on sign-in, codes, MCP and uploads | Deploy |
| Cron Triggers (3) | Scheduled posts, clean-up, refreshes and open metrics | Deploy |
| Workers Logs | Logs | Deploy |
| Secrets | The names in step 2.5 and section 3 | Wrangler |
| Queues, Analytics Engine | Not used | Nothing |

`secrets.required` in `wrangler.jsonc` lists the required secrets, and [scripts/optional-secrets.ts](scripts/optional-secrets.ts) the optional ones. Every other setting is a `var` in `wrangler.jsonc`, with a comment. Set any of them by name in `.env.production.local`.

## Instructions for coding agents

This section is for Claude Code, Codex, Cursor, Grok Bot or any agent asked to deploy Glendy. Follow sections 1 to 4 in order.

**Rules**

- Never print a secret, commit one, or put one in a command's arguments. Send them with `--secrets-file` or `wrangler secret bulk <file>`, and delete the file afterwards.
- Never edit `wrangler.jsonc` to hold an account ID, database ID or domain. They belong in `.env.production.local`.
- Never invent a value. If a build names something missing, get it or ask.
- Before you create or deploy anything, show the person the output of `npx wrangler whoami` and have them confirm the account.
- Don't delete or recreate a D1 database, bucket or Worker that already exists. Ask.
- Read `AGENTS.md` before you change code.

**Ask the person first, in one message**

1. Which Cloudflare account, and is it on Workers Paid?
2. Which hostname, on which domain in that account?
3. The sender address for email.
4. The company name and contact email for the legal pages.
5. Which integrations: Google sign-in, YouTube, TikTok, Instagram and Facebook, Apify, AI Gateway, Stripe, PostHog?
6. Should sign-up stay open after their account exists?

**What only a person can do**

- `npx wrangler login`. Without a browser, ask them to set `CLOUDFLARE_API_TOKEN` in your environment. Start from the "Edit Cloudflare Workers" template and add edit access to D1, Vectorize, Workers AI, Containers, Email Sending and Turnstile. The template already covers Workers KV Storage.
- Create the Google, TikTok, Meta, Apify, Stripe and AI Gateway credentials. Give them the exact redirect URIs from section 3 with their origin filled in, and ask them to put the values in `.prod.vars` themselves.
- App reviews by TikTok, Meta and Google (for YouTube). These take days or weeks, so deploy the core app first.

**Run it**

| Step | Command | Done when |
| --- | --- | --- |
| Check the code | `npm ci && npm run check` | Exit 0 |
| Confirm the account | [2.1](#21-sign-in-to-cloudflare) | The person confirms the account that `npx wrangler whoami` lists, and `CLOUDFLARE_ACCOUNT_ID` is exported |
| Create resources | [2.2](#22-create-the-resources) | `npx wrangler d1 list`, `r2 bucket list` and `vectorize list` show them |
| Write the settings | [2.3](#23-describe-the-deployment) | The next step stops naming missing values |
| Test the build | `GLENDY_DEPLOY=1 npm run build && npx wrangler deploy --dry-run` | Exit 0, and `dist/server/wrangler.json` holds the right `account_id`, `routes` and `database_id` |
| Email, Turnstile, secrets | [2.4](#24-set-up-email-and-turnstile), [2.5](#25-write-the-secrets) | `.prod.vars` has six non-empty names |
| Deploy | [2.6](#26-deploy) | Exit 0, and the output names the person's hostname |
| Prove it | [Section 4](#4-check-the-deployment) | Every check passes. Have the person do the browser steps that need their inbox or accounts. |

Each step is safe to repeat. "Already exists" from a create command means the step is done: read the ID with the matching `list` command. Finish by reporting the URL, what each check returned, which integrations are on, and what still waits on the person.
