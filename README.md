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
| Bot protection on auth forms | Turnstile | `src/components/turnstile.tsx`, captcha plugin in `src/server/auth.ts` |
| Abuse limits on auth endpoints | Workers Rate Limiting, bindings `AUTH_LIMITER` and `OTP_LIMITER` | `src/routes/api/auth/$.ts` |
| Secrets | Wrangler secrets (`.dev.vars` locally) | `wrangler.jsonc` `secrets.required` |

KV is not used. Sessions live in D1 because KV is eventually consistent, so a sign-out or revoked session can stay valid at other locations for up to a minute. Rate limits use the Rate Limiting binding, which is built for counters, instead of read-modify-write on KV keys.

## Non-Cloudflare exceptions

| Dependency | Why |
| --- | --- |
| Better Auth (library, runs inside the Worker) | Cloudflare has no first-party end-user auth product. Cloudflare Access covers workforce and Zero Trust access, not customer sign-up. Better Auth runs on Workers and stores everything in D1, so no external auth service is involved. |
| Google OAuth | Requested sign-in method. Google is the identity provider by definition. |
| Drizzle ORM (library) | Typed queries and migrations on top of D1. Not a hosted service. |

## Cloudflare account

Every Glendy resource belongs in the **YK Labs** account, ID `32967fffa44c1d38bc86ab6e4e419edb`. `wrangler.jsonc` pins this with `account_id`, so Wrangler never prompts for an account or falls back to a different one. Never use the personal account "Thomas@yklabs.io's Account" (`4b0de17a66c8e2cf1ff11fba44d1d829`).

Before any remote command, run `npx wrangler whoami` and confirm the list includes YK Labs. If it doesn't, stop and get access first.

These resources exist in YK Labs.

| Resource | Identifier | Notes |
| --- | --- | --- |
| D1 database `glendy` | `70f505f3-2354-4768-8160-69ad2186d47c` | Region ENAM. Migration `0000_init` applied. |
| Zone `glendy.ai` | `c82b69bb414640158dc8d3be9c1658c1` | Free plan. Already on Cloudflare DNS (registered at Namecheap). `www` points to Vercel and root MX is Namecheap forwarding; both untouched. |
| Email Sending on `glendy.ai` | Return-path `cf-bounce.glendy.ai` | MX, SPF and DKIM on `cf-bounce`. `_dmarc` is `p=none` (monitor only) so other mail sent as @glendy.ai is not rejected. Tighten to `p=quarantine` or `p=reject` once only Glendy sends as this domain. |
| Turnstile widget "Glendy" | Site key `0x4AAAAAAF-0JyyoD_5TzBvO` | Managed mode, hostnames `glendy.ai` and `localhost`. The secret key is in the dashboard under Turnstile > Glendy. |
| Workers plan | Workers Paid | Already active on the account, so Email Service can send to any recipient. |

Google OAuth lives in Google Cloud project `glendy` (`glendy-514522`), owned by `thomas@yorby.ai`:

- The consent screen "Glendy" is External and in **Testing** mode.
- The only test user is `thomas@yorby.ai`. Publish the app under Google Auth Platform > Audience before launch, otherwise other Google accounts are refused.
- OAuth client "Glendy web" allows the origins `https://glendy.ai` and `http://localhost:3000`, with `/api/auth/callback/google` redirects on both.
- Google shows a client secret only once, at creation. It is stored in your local `.dev.vars`. If that file is lost, add a new secret to the client in the console.

## Local development

Requirements: Node 22+ and npm.

```sh
npm install
cp .dev.vars.example .dev.vars        # then set BETTER_AUTH_SECRET: openssl rand -base64 32
npm run db:migrate:local              # creates the local D1 database under .wrangler/
npm run dev                           # http://localhost:3000
```

Local dev needs no Cloudflare login:

- D1 and Rate Limiting run as local simulations.
- The `EMAIL` binding is simulated. Each email prints to the dev server log with its subject, which contains the code (for example `Subject: Verify your email: 123456`).
- `.dev.vars.example` ships Cloudflare's public Turnstile test keys, which always pass. The widget shows a "for testing only" banner.
- Google sign-in is hidden while `GOOGLE_CLIENT_ID` is empty. With the real client in `.dev.vars` it works against `localhost:3000` for the test users.
- Local D1 state is keyed by `database_id`. After pulling a change to it, run `npm run db:migrate:local` again.

Checks:

```sh
npm run check          # typecheck, lint, unit tests, production build
npm run verify:flow    # end-to-end proof of the whole flow (see below)
```

`npm run verify:flow` starts its own dev server on the `BETTER_AUTH_URL` port (stop `npm run dev` first) and drives your installed Google Chrome headlessly through `playwright-core`. It reads each emailed code from the `EMAIL` binding's local log and checks D1 rows with `wrangler d1 execute`. It runs 30 checks:

- Guards redirect correctly for each kind of viewer.
- Sign-up, the emailed code, all three onboarding steps, and the saved profile row work end to end.
- Email-code and password login work.
- A second sign-up cannot replace an existing password.
- Turnstile is enforced, disabled endpoints return 404, cross-site server function calls get 403, and the code-send limiter returns 429.

## Environment and secrets

| Name | Required | Purpose |
| --- | --- | --- |
| `DB` | Binding | D1 database `glendy` |
| `EMAIL` | Binding | Email Service sender |
| `AUTH_LIMITER`, `OTP_LIMITER` | Binding | Rate limits (30 auth POSTs and 5 code sends per minute, per IP and path) |
| `BETTER_AUTH_SECRET` | Yes | Signs sessions and tokens. `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | Yes | Public origin, such as `https://glendy.example.com` |
| `EMAIL_FROM` | Yes | Sender address on a domain onboarded to Email Service |
| `TURNSTILE_SITE_KEY` | Yes | Turnstile widget site key (public) |
| `TURNSTILE_SECRET_KEY` | Yes | Turnstile secret key |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Yes | Google OAuth client. An empty value hides the Google button. They must stay in `secrets.required`: Wrangler only passes declared names from `.dev.vars` to the Worker. |

## Deployments

Live at **https://glendy.dohyun.workers.dev** (Worker `glendy` in YK Labs).

Every merge to `main` deploys automatically through [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/), Cloudflare's Git integration for Workers. The Worker is connected to `YK-Labs-Inc/glendy` with these settings:

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Build command | `npm run check` (typecheck, lint, unit tests, production build; a failure stops the deploy) |
| Deploy command | `npx wrangler d1 migrations apply DB --remote && npx wrangler deploy` |
| Preview builds | Off (previews would need their own secrets and database) |
| Node | 22, from `.node-version` |

**Adding a migration.** Change `src/server/db/schema.ts`, run `npm run db:generate`, commit the new file under `drizzle/`, and merge. The next build applies it to the remote D1 database before the new code goes live. Migrations must be backward compatible: the old code serves traffic until the deploy step finishes.

**Secrets.** Deploys never delete secrets, so each merge reuses the 7 secrets set on the first deploy. To change one, run `npx wrangler secret put <NAME>`; that takes effect immediately without a rebuild. Production uses:

- `BETTER_AUTH_URL=https://glendy.dohyun.workers.dev`
- `EMAIL_FROM=no-reply@glendy.ai`
- `TURNSTILE_SITE_KEY=0x4AAAAAAF-0JyyoD_5TzBvO` and the widget's secret key.
- The Google client ID and secret.
- Its own `BETTER_AUTH_SECRET`, separate from the local one.

**Moving to `glendy.ai`.** Today `http://glendy.ai` redirects to the Vercel site on `www`. To serve Glendy on the apex:

1. Add a custom domain to the Worker. This replaces the apex redirect.
2. Set `BETTER_AUTH_URL` to `https://glendy.ai`.
3. The Google client and Turnstile widget already allow `glendy.ai`.

**Google sign-in for everyone.** The OAuth app is still in Testing mode. Publish it under Google Auth Platform > Audience.

## How routing works

`src/lib/access.ts` is the single source of truth for who may enter which area. Each guarded route calls `guard(area)` in `beforeLoad`, which loads the viewer on the server and redirects when needed. `src/lib/access.test.ts` covers the full table.

| Viewer | Public (`/`) | Guest-only (`/login`, `/signup`) | `/onboarding` | `/app` |
| --- | --- | --- | --- | --- |
| Signed out | Allowed | Allowed | → `/login` | → `/login` |
| Signed in, onboarding not finished | Allowed | → `/onboarding` | Allowed | → `/onboarding` |
| Signed in, onboarding finished | Allowed | → `/app` | → `/app` | Allowed |

After any successful sign-in, the client navigates to `/app`, and the guard sends new users on to `/onboarding`. A session whose email is not verified counts as signed out.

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
- Onboarding steps and options: `src/routes/onboarding.tsx`. Stored fields live in the `profile` table in `src/server/db/schema.ts`. After a schema change, run `npm run db:generate` and then `npm run db:migrate:local`.
- Auth methods and policies: `src/server/auth.ts`.
