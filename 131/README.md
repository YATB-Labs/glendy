# PR 131 proof

## Grok Build VM (this cloud agent)

Injected secret names: `NGROK_AUTHTOKEN` only.

- `INFISICAL_GLENDY_DEV_TOKEN`: absent
- `CLOUDFLARE_API_TOKEN`: absent

`node scripts/cloud-dev-vars.ts` exit 1, names `INFISICAL_GLENDY_DEV_TOKEN`, does not write fakes. See `missing-secret.log`.

Infisical CLI v0.45.21 is installed. App start, Infisical key-name proof, signup, real Apify, and real AI Gateway were not run: no fake fallback.

Remote Workers AI / Vectorize stayed off (`CLOUDFLARE_API_TOKEN` absent).

## Earlier verify:flow on fakes

`GLENDY_LOCAL_BINDINGS=1 npm run verify:flow -- --features login-guards,auth-onboarding` — PASS: 37 checks.

## Thomas (Mac)

`scripts/cloud-dev-vars.ts` with a YATB `dev:/` service token: 21 keys, mode 600, localhost auth, Apify `api.apify.com`, empty AI URL. Missing / staging-only / prod-only tokens exit 1.
