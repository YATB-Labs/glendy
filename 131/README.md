# PR 131 proof (partial)

Secrets were not injected on this Cloud Agent VM (`CLOUD_AGENT_INJECTED_SECRET_NAMES` is only `NGROK_AUTHTOKEN`). Infisical pull, real AI Gateway, and real Apify could not run until `INFISICAL_GLENDY_CLIENT_SECRET` (and `CLOUDFLARE_API_TOKEN` for remote Workers AI) are on the saved environment.

## Missing Infisical secret (no fake fallback)

See `missing-secret.log`. The process exits 1 and names `INFISICAL_GLENDY_CLIENT_SECRET`.

## verify:flow on fakes

`GLENDY_LOCAL_BINDINGS=1 npm run verify:flow -- --features login-guards,auth-onboarding`

PASS: 37 checks (features: login-guards, auth-onboarding)

The run uses `scripts/verify-fake-dev-vars.ts` so Infisical real origins are not required.

## Not yet proven (blocked on secrets)

- `.dev.vars` key names from Infisical `dev`
- `BETTER_AUTH_URL` host localhost after Infisical pull
- empty `AI_GATEWAY_BASE_URL` / Apify `api.apify.com`
- app start + sign-up with Infisical keys
- one real AI Gateway call and one real Apify call
