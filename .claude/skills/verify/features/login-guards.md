# Login and route guards

A returning user signs in with a password or an emailed code. Guards send each kind of viewer to the right area. `src/lib/access.ts` is the single source of truth.

## Sub-features

- Password login and email-code login at `/login`. Closed in production builds until launch (`SIGN_IN_OPEN` in `src/lib/access.ts`); open under `vite dev`.
- Guards: a signed-out viewer goes to `/login`, a viewer mid-onboarding goes to `/onboarding`, and an onboarded viewer goes to `/analytics`.
- Abuse controls: Turnstile is enforced, disabled Better Auth endpoints return 404, a cross-site server function call gets 403, and the code-send limiter returns 429.

## How to get to it (user POV)

Open `/login`, enter email and password (or request a code), and land on `/analytics`. Visit `/analytics` while signed out and land on `/login`.

## Driving it with verify:flow

`npm run verify:flow` covers every row of the guard table in the README, both login methods, and the abuse controls. Look for the guard redirect `✓` lines, the login `✓` lines, and `Rate limiting ✓ OTP send endpoint returns 429`.

## Gotchas

- A session whose email is not verified counts as signed out.
- The 429 check sends up to 8 rapid code requests. Wait a minute before you drive login by hand on the same IP.
