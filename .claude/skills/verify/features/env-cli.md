# Env sync with Infisical

Infisical project Glendy is the source of truth. `dev` feeds `.dev.vars`, and `prod` feeds the secrets on the Worker `glendy` in YK Labs. The code is `scripts/env.ts`, with the pure drift logic in `scripts/env-drift.ts`. The human guide is `docs/dev-setup.md`.

## Sub-features

- `env:pull`: writes `.dev.vars` from `dev` (mode 600, atomic) and prints key names and a count.
- `env:pull:prod`: asks you to type `prod`, adds a `# PROD KEYS LOADED INTO .dev.vars` first line, prints a red banner, and lists empty prod keys.
- `env:push:prod`: checks the account, then pipes non-empty prod values into `wrangler secret bulk` on stdin after you type `glendy`. `--dry-run` stops before Wrangler.
- `env:check`: compares key names across the example, Infisical dev and prod, the Worker, and `secrets.required`. Supports `--json` and `--skip=`.

## How to get to it (user POV)

Run `npm run env:pull` and the rest from the repo root. Infisical commands need `infisical login` or `INFISICAL_TOKEN`. Worker commands need a Wrangler login with access to YK Labs.

## Driving it with the shell

```sh
npm run -s env:pull; stat -f 'mode=%Lp' .dev.vars; head -1 .dev.vars | cut -c1-30
echo no | npm run -s env:pull:prod; echo "exit=$?"           # must print "Aborted. Nothing changed." and exit 1
npm run -s env:push:prod -- --dry-run                        # names to push and skip; "wrangler secret bulk was not called"
npm run -s env:check; echo "exit=$?"                         # 0 = no drift, 1 = drift or a source unavailable
npm run -s env:check -- --skip=infisical --json
```

Failure paths worth driving:

- Unset `INFISICAL_TOKEN` with no login: the message names `infisical login`.
- `CLOUDFLARE_ACCOUNT_ID=<other id> npm run env:push:prod -- --dry-run`: aborts.
- `--dryrun` (typo): rejected.

To prove the prod-pull success path without putting prod values on disk, put a stub `infisical` that prints fake `KEY='x'` lines first on `PATH`, answer `prod`, and check the marker line. Then run `npm run env:pull` with the same stub and look for `Switched .dev.vars back from prod to dev.`

## Gotchas

- In zsh, `cmd 2>&1 >/dev/null | head` still pipes stdout because of MULTIOS. Never use that pattern on `infisical export`: it prints every value.
- `infisical export -o <file>` creates the file with mode 644. The script captures stdout instead.
- With no login and closed stdin, the Infisical CLI fails with "Failed to automatically trigger login flow" instead of prompting.
- `wrangler deploy` fails when a name in `secrets.required` has no Worker secret. That is why the TikTok and Meta keys sit in `NOT_YET_REQUIRED` and stay out of `secrets.required`.
- `env:check` currently exits 1: `BETTER_AUTH_SECRET` and `TURNSTILE_SECRET_KEY` are empty in Infisical prod, and only the Worker holds their live values.
