# Sign-up, email code and onboarding

A new visitor creates an account with email and password, proves the email with a 6-digit code, and completes three onboarding steps before reaching `/app`.

## Sub-features

- Sign-up form at `/signup` with a Turnstile widget.
- Email code step. The code arrives through the `EMAIL` binding, which is simulated locally and prints to the dev server log as `Subject: Verify your email: 123456`.
- Onboarding at `/onboarding`, three steps, saved to the `profile` table.
- Signing up again with an existing email signs the user in and keeps the original password.

## How to get to it (user POV)

Open `/`, choose sign up, fill in name, email and password, enter the emailed code, and answer the three onboarding steps. You land on `/app`.

## Driving it with verify:flow

`npm run verify:flow` drives this whole journey in headless Chrome with a fresh `verify+<timestamp>@example.com` user. The proof is in the `✓` lines under the sign-up and onboarding sections, the D1 profile-row check, and `PASS: 30 checks`.

## Gotchas

- The harness serves on the `BETTER_AUTH_URL` port with `--strictPort`. If another checkout holds that port, point `BETTER_AUTH_URL` at a free one.
- The OTP limiter allows 5 code sends per minute per IP and path. Back-to-back runs within a minute can hit a 429 early.
- `.dev.vars` values may be single-quoted (`env:pull` writes `KEY='value'`). Read them with `node:util` `parseEnv`, never with a regex.
