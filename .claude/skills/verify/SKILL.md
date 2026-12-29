---
name: verify
description: Drive Glendy (TanStack Start on a local Cloudflare Worker) the way a user does and capture proof, through `npm run verify` (one PASS or FAIL line per step, `--json` for summary.json) over local fakes, with no paid service. Use after changing auth, onboarding, video to carousel (`/carousels`, `src/server/carousel/`), slide comments (`src/server/carousel/comments.ts`), styles (`/styles`, `src/server/styles/`), the media library (Uploads, `src/server/library/`), video projects (`/videos`, `src/server/videos/`), routing guards, TikTok, Meta or YouTube connect, account sync, publishing (the composer on `/calendar`, `src/server/publish/`), brand assets or head tags, `.dev.vars` handling, `scripts/env.ts`, or the deploy config (`scripts/deploy-config.ts`).
---

# Verify Glendy

Every journey runs locally against fakes (TikTok, Meta, YouTube, Apify, AI and Loops servers in `scripts/fake-*.ts`) on a fresh local Worker. No step calls a paid service. Long form: `docs/verify/README.md`.

## Hard rules

- Never print a secret value. Prove env work by key names and value lengths. Don't `cat` `.dev.vars`.
- Never run `npm run env:push:prod` without `--dry-run`, `wrangler secret put|bulk|delete`, `wrangler deploy`, or `db:migrate:remote`. They change production.
- Never kill a process you did not start.

## Launch

1. `npm ci` if `node_modules` is missing.
2. Start Docker (OrbStack on macOS). The video-to-carousel ffmpeg container needs it.
3. `npx playwright-core install webkit` once, for `verify:landing`, which also drives Safari's engine.
4. Nothing else. Each script writes a fake `.dev.vars` when there is none (removed on exit), or sets the user's aside and restores it, and starts its own `vite dev` and fakes on its own port.

## Doctor

Read-only checks:

```sh
docker info --format '{{.ServerVersion}}'             # a running engine
ls "/Applications/Google Chrome.app"                  # macOS; Linux: google-chrome --version
lsof -nP -iTCP:3100 -sTCP:LISTEN                      # empty: verify:flow serves on BETTER_AUTH_URL's port
npm run -s verify -- --list                           # the plan for this branch
```

## Drive

```sh
npm run verify -- --json                    # the features this branch touched
npm run verify -- --feature carousels       # one feature (repeatable, or comma-separated)
npm run verify -- --all --json              # every feature
```

Each step prints `PASS|FAIL <features>: <command> (N checks, Xs)`, and on failure its `failed:` check and `log:`. `MANUAL` lines are journeys a person must drive, with the reason (live TikTok and Meta OAuth, Stripe sandbox billing, Vectorize search and delete, real Infisical). Exit 0 means every step passed.

After a failure, rerun only the failing feature. `npm run verify:flow -- --features <id> --keep` leaves the server and fakes up, with the user's login printed, until Ctrl-C. Feature ids, sources and proofs are in `features/`. The detail is in `docs/verify/<id>.md`.

## Evidence

- `--json` writes `summary.json` beside one log per step in `$TMPDIR/glendy-verify/<timestamp>/` (`VERIFY_EVIDENCE=<dir>` to choose): `{ ok, seconds, results: [{ features, command, status, checks, failed, evidence, seconds }] }`.
- `VERIFY_SHOTS=<dir>` saves full-page screenshots at 1280px and 390px. A failure saves `verify-failure-<ts>.png` there (or in `$TMPDIR`).
- A proof is the command, its exit code, and the end state it checked. Quote the PASS line and the summary, not your reading of the UI.

## Cleanup

- Each script stops its own server and fakes and restores `.dev.vars`. Confirm nothing listens on the ports you used.
- Leave `.wrangler/` alone. `verify:flow` keeps its newest `.wrangler/verify/run-<id>/` for a look after a failure.
- Keep the evidence folder.

## Gotchas

- Better Auth rejects any origin other than `BETTER_AUTH_URL`, so each script serves on the port it writes there.
- Send sign-in codes at most once a minute: the limit is 5 a minute per IP, and verify:flow sends several.
- A `VERIFY_STATE` pointed at a used state fails at Convert with `not_a_video`. Leave it unset for a fresh copy.
- posthog-js drops headless Chrome as a bot. `verify:posthog` sets a desktop user agent and launches Chrome without the AutomationControlled flag.
