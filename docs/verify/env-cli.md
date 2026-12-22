# Env sync with Infisical

For a team that uses Infisical, it is the source of truth. `dev` feeds `.dev.vars`, and `prod` feeds secrets on the Worker `glendy`. The project and the account come from `INFISICAL_PROJECT_ID` and `CLOUDFLARE_ACCOUNT_ID`. The code is `scripts/env.ts`, with the pure drift logic in `scripts/env-drift.ts`. The human guide is `docs/dev-setup.md`.

## Sub-features

- `env:pull`: writes `.dev.vars` from `dev` (mode 600, atomic) and prints key names and a count.
- `env:pull:prod`: asks you to type `prod`, adds a `# PROD KEYS LOADED INTO .dev.vars` first line, prints a red banner, and lists empty prod keys.
- `env:push:prod`: checks the account, then pipes non-empty prod values into `wrangler secret bulk` on stdin after you type `glendy`. `--dry-run` stops before `secret bulk`.
- `env:check`: compares key names across the example, Infisical dev and prod, the Worker, and `secrets.required`. Supports `--json` and `--skip=`.
- `cloud:dev-vars`: checks that the saved cloud token has read access to exactly one project's `dev:/`, then writes `.dev.vars` with mode 600 and logs only key names and fixed overrides. See the Cloud Agent section of the verification skill for the isolated run.

## How to get to it (user POV)

Run `npm run env:pull` and the rest from the repo root with an Infisical profile or `INFISICAL_TOKEN` that can read the project. Worker commands need a Wrangler login with access to the account. Use `npm run env:check -- --skip=worker` to check both Infisical environments without calling Wrangler.

## Driving it

`npm run verify:env-cli` runs `scripts/env.ts` in a temporary directory with stub `infisical` and `npx wrangler` binaries first on `PATH`. Every Infisical value is a canary, and each run's output must not contain it. It checks: `pull` (mode 600, every key named), `pull:prod` answered "no" (aborts, file unchanged) and "prod" (the marker line), `pull` switching back, `push:prod --dry-run` (no `secret bulk`), the `--dryrun` typo, a `NAME_YATB` key sent as `NAME`, a push refused while another `NAME_YATB` key is missing or while the shell and `.env.production.local` name different accounts, an account the login can't reach, a missing `CLOUDFLARE_ACCOUNT_ID` or `INFISICAL_PROJECT_ID`, no Infisical login, and `check --skip=worker --json`. Pass ends `PASS: 25 checks`.

Against the real sources: `npm run -s env:check` (exit 0 means no drift) and `npm run -s env:push:prod -- --dry-run`.

## Gotchas

- In zsh, `cmd 2>&1 >/dev/null | head` still pipes stdout because of MULTIOS. Never use that pattern on `infisical export`: it prints every value.
- `infisical export -o <file>` creates the file with mode 644. The script captures stdout instead.
- With no login and closed stdin, the Infisical CLI fails with "Failed to automatically trigger login flow" instead of prompting.
- `wrangler deploy` fails when a name in `secrets.required` has no Worker secret. That is why the keys of optional integrations sit in `scripts/optional-secrets.ts` and stay out of `secrets.required`.
