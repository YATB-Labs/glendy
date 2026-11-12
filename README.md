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

No remote resources exist yet. This branch was built and tested with local simulation only, because Wrangler was not logged in during setup.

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
- Google sign-in is hidden while `GOOGLE_CLIENT_ID` is empty.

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
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | No | Google OAuth client. Empty or unset hides the Google button. They are deliberately left out of `secrets.required` so deploys work without Google. |

## Production setup checklist

Do every step against the YK Labs account. Nothing here has been done yet.

1. **Log in.** Run `npx wrangler login`, then `npx wrangler whoami`, and confirm YK Labs is listed.
2. **D1.** Run `npx wrangler d1 create glendy` and add the printed `database_id` to the `d1_databases` entry in `wrangler.jsonc`. Then run `npm run db:migrate:remote`. If you skip the create step, `wrangler deploy` provisions the database automatically, but you then have to apply migrations after the first deploy.
3. **Turnstile.** In the dashboard, go to Turnstile and add a widget. Set its hostnames to the production domain (add `localhost` only on a separate dev widget). Copy the site key and secret key.
4. **Email Service.** Go to Compute > Email Service > Email Sending > Onboard Domain and pick the sending domain. The domain must use Cloudflare DNS. Sending to arbitrary recipients requires the **Workers Paid** plan. Without it, Email Service only delivers to verified destination addresses in the account. Set `EMAIL_FROM` to an address on that domain, such as `no-reply@yourdomain.com`.
5. **Google OAuth.** In Google Cloud Console, create an OAuth client of type "Web application". Add these authorized redirect URIs:
   - `https://<production-host>/api/auth/callback/google`
   - `http://localhost:3000/api/auth/callback/google` (local testing)
6. **Secrets.** Run `npx wrangler secret put <NAME>` for each name in the table above.
7. **Deploy** when ready: `npm run deploy`. This MVP has not been deployed.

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
