# Security policy

## Report a vulnerability

Please report it in private, through **Security → Report a vulnerability** on this GitHub repository. Don't open a public issue or pull request.

Include what an attacker could do, the steps to reproduce it, and the version (commit) you tested. Test only against your own deployment or a local one, never against other people's accounts or data.

## Supported versions

Fixes land on `main`. If you host Glendy yourself, deploy the latest `main` to get them.

## If you host Glendy yourself

- Generate your own `BETTER_AUTH_SECRET` and `TOKEN_ENCRYPTION_KEY`. Never reuse values from `.dev.vars` or `.dev.vars.example`.
- Use a real Turnstile widget. The keys in `.dev.vars.example` are Cloudflare's test keys, which let every request through.
- Close sign-up when you don't need it (`VITE_PUBLIC_SIGN_UP_ENABLED`), and set spend limits on the paid services you connect.
- Keep the R2 buckets private. The Worker serves files, with signed URLs that expire.

[SELF_HOSTING.md](SELF_HOSTING.md) has the full setup.
