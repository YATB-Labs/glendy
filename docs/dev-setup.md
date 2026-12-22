# Developer setup and secrets

[Infisical](https://infisical.com) is the single source of truth for Glendy's environment variables. Never edit `.dev.vars` by hand, and never set a Worker secret with `wrangler secret put`. Change the value in Infisical, then pull or push it.

| Infisical environment | Feeds | Command |
| --- | --- | --- |
| `dev` | Your local `.dev.vars` | `npm run env:pull` |
| `prod` | Secrets on the Worker `glendy` in the account `CLOUDFLARE_ACCOUNT_ID` names | `npm run env:push:prod` |
| `staging` | Nothing. Unused. | |

This page is for a team that keeps its values in Infisical, as Glendy's own does. Infisical is optional: [SELF_HOSTING.md](../SELF_HOSTING.md) needs only Wrangler.

Set these two once, in your shell profile or in `.env.production.local` (copied from `.env.example`, ignored by git). The scripts read both places:

- `INFISICAL_PROJECT_ID`: the project's ID, from its settings page. Every key lives at path `/`.
- `CLOUDFLARE_ACCOUNT_ID`: the account the Worker runs in. Local dev also needs it for real AI Gateway calls.

## First-time setup

1. Install the Infisical CLI:

   ```sh
   brew install infisical/get-cli/infisical
   ```

2. Log in to **Infisical Cloud (US Region)** with an account that can access the project.

   ```sh
   infisical login
   ```

   If you use multiple Infisical profiles, run `infisical profile list`, then run `infisical profile bind <profile>` from this checkout.

3. Install and start [Docker Desktop](https://docs.docker.com/desktop/) (or another Docker engine). `npm run dev` builds and runs the video-to-carousel ffmpeg container (`containers/media/`) locally. On Apple Silicon the first build runs under emulation and takes several minutes; later starts reuse it.

   Or run `scripts/run-glendy` (also `npm run run-glendy`). It starts OrbStack on macOS (or uses Docker Engine on Linux), creates a fake-server `.dev.vars` if there is none, applies local migrations, downloads the starter styles' slides, starts the fake TikTok, Meta, Apify and AI servers that `.dev.vars` points at, and starts the app. Ctrl-C stops everything it started.

4. Install dependencies, pull your dev keys, and start the app:

   ```sh
   npm install
   npm run env:pull           # writes .dev.vars from Infisical dev
   npm run db:migrate:local   # creates the local D1 database under .wrangler/
   npm run starters:r2        # downloads the starter styles' slides to local R2
   npm run dev                # http://localhost:3000
   ```

`env:pull` writes `.dev.vars` atomically with file mode 600 and prints only the key names. Run it again whenever someone changes a dev value.

For CI or another machine without a browser, set `INFISICAL_TOKEN` to a machine identity access token instead of running `infisical login`. The CLI reads it directly.

Without Infisical access, copy `.dev.vars.example` to `.dev.vars` and set `BETTER_AUTH_SECRET`. The example holds safe placeholders and Cloudflare's public Turnstile test keys.

## Cloud Agent (Grok Build)

`.cursor/environment.json` installs Docker Engine, docker-buildx, and Infisical CLI v0.45.21. `.cursor/start.sh` verifies the scope of the Infisical service token, exports **dev only** into `.dev.vars` (`npm run cloud:dev-vars`), then starts `scripts/run-glendy`.

Configure these secrets on the **saved** Cloud Agent environment. Future agents only see them if they are bound there:

| Secret | Required | Used for |
| --- | --- | --- |
| `INFISICAL_GLENDY_DEV_TOKEN` | yes | Service token created in the project under **Access Control → Service Tokens** with read permission and a single scope of `dev:/`. |
| `CLOUDFLARE_API_TOKEN` | for Workers AI / Vectorize | When set, Vite keeps remote bindings so Whisper and Vectorize work. When unset, start sets `GLENDY_LOCAL_BINDINGS=1` and those features stay off. Never used to deploy. |

After the pull, start overrides only localhost needs: `BETTER_AUTH_URL=http://localhost:3000`, `APIFY_API_ORIGIN=https://api.apify.com`, empty `AI_GATEWAY_BASE_URL` (real Cloudflare AI Gateway via `AI_GATEWAY_TOKEN`). TikTok and Meta stay on Infisical `dev` (real hosts). OAuth consent for those platforms will not return to localhost.

`npm run dev` with the pulled `.dev.vars` calls the real AI Gateway, with or without `GLENDY_LOCAL_BINDINGS=1`. Mac `npm run run-glendy` is unchanged: without `GLENDY_CLOUD_REAL_ENV=1` it creates a fake `.dev.vars` from `.dev.vars.example` and points empty `AI_GATEWAY_BASE_URL` at the fake AI on `:3104`. `npm run verify:flow` always swaps in a fake file for the run (example plus `AI_GATEWAY_BASE_URL=http://localhost:3104`) so it never calls paid APIs, then restores Infisical `.dev.vars`.

## Commands

| Command | What it does |
| --- | --- |
| `npm run env:pull` | Writes `.dev.vars` from Infisical `dev`. Also switches back after `env:pull:prod`. |
| `npm run env:pull:prod` | Writes `.dev.vars` from Infisical `prod` after you type `prod`. Marks the file and prints a red banner. |
| `npm run env:push:prod -- --dry-run` | Lists the secrets that a push would set, and the ones it would skip. Changes nothing. |
| `npm run env:push:prod` | Sets every non-empty Infisical `prod` value as a secret on the Worker `glendy`, after you type `glendy`. |
| `npm run env:check` | Compares key names across all sources and exits 1 on drift. See [Checking for drift](#checking-for-drift). |

## Debugging with production keys

1. Run `npm run env:pull:prod` and type `prod`. The first line of `.dev.vars` now says `# PROD KEYS LOADED INTO .dev.vars`, and the command lists any key that is empty in prod.
2. Debug. Your local D1 database is still the local one, so no production data is involved. The prod `BETTER_AUTH_URL` is the public site, so sign-in on `localhost:3000` fails its origin check. To sign in locally, change that one line to `http://localhost:3000`.
3. Run `npm run env:pull` to switch back to dev. Do this before `npm run verify:flow`, which reads its port from `BETTER_AUTH_URL`.

## Changing a production value

1. Change the value in Infisical `prod`.
2. Run `npm run env:push:prod -- --dry-run` and read the list.
3. Run `npm run env:push:prod` and type `glendy`. The new value takes effect immediately. No deploy is needed.

## Adding a new key

1. Add the key to Infisical `dev` and `prod` with the same name. If you don't have the prod value yet, leave it empty: push skips empty values.
2. Add the key to `.dev.vars.example` with a safe placeholder or an empty value, and a comment that explains it.
3. When code starts to read the key, declare it, because Wrangler passes only declared names from `.dev.vars` to the Worker. A key every deployment needs goes in `secrets.required` in `wrangler.jsonc`; then run `npm run cf-typegen`. A key the code can do without goes in `scripts/optional-secrets.ts` and `src/optional-secrets.d.ts`.
4. For a required key, run `npm run env:push:prod` **before** you merge. `wrangler deploy` fails when a name in `secrets.required` has no secret on the Worker, so a merge with an unset required key breaks the deploy.
5. Run `npm run env:check`. It must pass.

To remove a key, delete it from Infisical, `.dev.vars.example` and `secrets.required`, then run `npx wrangler secret delete <NAME>`. Push never deletes Worker secrets.

## Checking for drift

`npm run env:check` reads key names, never values, from five sources:

- `.dev.vars.example`
- Infisical `dev`
- Infisical `prod`
- The Worker's secrets (`wrangler secret list`)
- `secrets.required` in `wrangler.jsonc`

Infisical is the reference. For each source, the check reports the keys that are **missing** (in Infisical, not in the source) and the keys that are **extra** (in the source, not in Infisical). It also reports each required key whose Infisical `prod` value is empty. Push skips that key, so the live value exists only on the Worker.

Keys in `scripts/optional-secrets.ts` can be missing from the Worker and from `secrets.required`: the code reads them only when they are set. `vite.config.ts` declares them for `vite dev` alone, so `.dev.vars` still reaches the local Worker. They stay out of `secrets.required` because a required name without a Worker secret fails `wrangler deploy`.

| Option | Effect |
| --- | --- |
| `--json` | Prints the result as JSON. |
| `--skip=<sources>` | Comma-separated list from `example`, `dev`, `prod`, `worker`, `required`, or `infisical` for both Infisical environments. |

The command exits 0 when there is no drift. It exits 1 on drift, or when a source it was asked to read is unavailable, such as when the Infisical or Wrangler login is missing. The message names the `--skip` option that leaves that source out.

## Safety rules in the scripts

- No command prints a value. Output shows key names and counts only.
- `env:push:prod` refuses to run unless `CLOUDFLARE_ACCOUNT_ID` is set and `wrangler whoami` lists that account.
- `env:push:prod` also refuses when the shell and `.env.production.local` name different accounts.
- A key named `NAME_YATB` in Infisical `prod` is pushed as `NAME`, in place of the plain key. Glendy's own project keeps a few from an account move. While it has any, a push needs the `_YATB` key of `AI_GATEWAY_TOKEN`, `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`, because the plain ones belong to the old account.
- Push sends values to `wrangler secret bulk` on stdin, never in arguments or a file.
- Push never sends an empty value, and never deletes a Worker secret.
