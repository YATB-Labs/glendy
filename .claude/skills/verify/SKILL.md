---
name: verify
description: Drive Glendy (TanStack Start on a local Cloudflare Worker) the way a user does and capture proof. Covers the web auth and onboarding flow and TikTok connect, import and covers, and video to carousel through `npm run verify:flow` (headless Chrome against a fake TikTok), a manual live TikTok run through the dev.glendy.ai tunnel, and the Infisical env CLI (`npm run env:*`). Use after changing auth, onboarding, video to carousel (`/carousels`, `src/server/carousel/`), styles (`/styles`, `src/server/styles/`), the media library (Uploads, `src/server/library/`), routing guards, TikTok or Meta connect, TikTok sync, publishing (the composer on `/calendar`, `src/server/publish/`), brand assets or head tags, `.dev.vars` handling, `scripts/env.ts`, or `scripts/cloudflare-migration.ts`.
---

# Verify Glendy

This skill covers the web app (sign-up, login, onboarding, TikTok connect and its background import, guards) the env CLI that syncs Infisical with `.dev.vars` and the Worker, and the Cloudflare migration CLI. `features/README.md` maps each feature to a journey.

## Hard rules

- Never print a secret value. Prove env work by key names and value lengths only. Don't `cat` `.dev.vars`.
- Never run `npm run env:push:prod` without `--dry-run`, `wrangler secret put|bulk|delete`, `wrangler deploy`, or `db:migrate:remote`. Those change production.
- Never kill a process you did not start. Other checkouts often hold port 3000.
- The `dev.glendy.ai` tunnel uses only the YK Labs Cloudflare account (`32967fffa44c1d38bc86ab6e4e419edb`) and the `glendy.ai` zone. Never add `dev.glendy.ai` as a route in `wrangler.jsonc`.

## Launch

Run from the checkout under test.

1. `npm ci` if `node_modules` is missing.
2. Create `.dev.vars` (gitignored, mode 600):
   - With YATB Glendy access: `npm run env:pull`. See [developer setup](../../../docs/dev-setup.md) for profile selection or `INFISICAL_TOKEN`.
   - Without it, build the file from the example with fresh secrets, and point the port at a free one (3100 below). The example already points TikTok at the fake server that `verify:flow` starts:

     ```sh
     umask 077 && SECRET="$(openssl rand -base64 32)" TOKEN_KEY="$(openssl rand -base64 32)" node -e '
     const fs=require("fs");let s=fs.readFileSync(".dev.vars.example","utf8");
     s=s.replace(/^BETTER_AUTH_SECRET=.*$/m,"BETTER_AUTH_SECRET="+process.env.SECRET).replace(/^TOKEN_ENCRYPTION_KEY=.*$/m,"TOKEN_ENCRYPTION_KEY="+process.env.TOKEN_KEY).replace(/^BETTER_AUTH_URL=.*$/m,"BETTER_AUTH_URL=http://localhost:3100");
     fs.writeFileSync(".dev.vars",s,{mode:0o600})'
     ```

   - If `.dev.vars` is the user's working copy (for example pointed at the tunnel), copy it aside first (`cp .dev.vars "$TMPDIR/devvars.before-verify"`) and put it back during cleanup.

3. For manual driving and `verify:styles`: `npm run db:migrate:local`, then `npm run starters:r2` once (local R2 copies of the starter styles' slides, which the draft model reads). Ready when every migration under `drizzle/` shows `✅` (or it reports none to apply). State lives in this checkout's `.wrangler/`, so checkouts don't share data. `verify:flow` needs neither: each run copies `.wrangler/verify/template-<hash>/` (migrated and seeded, rebuilt in about 40 seconds when a migration or a starter slide changes) to its own `.wrangler/verify/run-<id>/` and points `vite dev` at it (`scripts/verify-state.ts`). `VERIFY_STATE=<dir>` runs on that state instead.

`verify:flow` starts and stops its own `vite dev` on the `BETTER_AUTH_URL` port with `--strictPort`. Don't start `npm run dev` on that port first. For manual driving, `npm run dev -- --port 3100 --strictPort` is ready when it prints `Local:   http://localhost:3100/`. The port must match `BETTER_AUTH_URL`, because Better Auth rejects other origins. `scripts/run-glendy` does all of this for manual driving: it starts OrbStack on macOS (or Docker Engine on Linux; the video-to-carousel ffmpeg container needs a running Docker engine), makes a fake-server `.dev.vars` when there is none, migrates, starts the fakes `.dev.vars` points at and `vite dev`, and stops them on Ctrl-C.

## Cloud Agent (Grok Build)

`.cursor/environment.json` is the repo-managed Cloud Agent environment. `install` runs `npm ci`. `start` runs `.cursor/start.sh`: `dockerd` when systemd is not PID 1, scope check for a YATB Glendy service token, export **dev only** into `.dev.vars`, `GLENDY_CLOUD_REAL_ENV=1`, then `scripts/run-glendy`. Empty `AI_GATEWAY_BASE_URL` stays empty (real Cloudflare AI Gateway). Apify is `https://api.apify.com`. Fake TikTok/Meta/Apify/AI servers are not started. Chrome is `/usr/bin/google-chrome-stable` (`playwright-core` `channel: 'chrome'`).

Saved-environment secrets are `INFISICAL_GLENDY_DEV_TOKEN` (read-only, `dev:/`) and `CLOUDFLARE_API_TOKEN` (remote Workers AI and Vectorize). To drive the export alone, run `node /path/to/glendy/scripts/cloud-dev-vars.ts` from a private temporary directory with the token set. Check the generated file's permissions and key names without printing values, then delete the file.

Wait until `curl -fsS http://localhost:3000/` succeeds before driving the UI. `verify:flow` writes a fake `.dev.vars` from `.dev.vars.example` for the run, with `AI_GATEWAY_BASE_URL` set to the fake AI server (restored on exit; plain dev uses the real gateway) and starts its own server on `BETTER_AUTH_URL` with `GLENDY_LOCAL_BINDINGS=1`. Stop `run-glendy` first if port 3000 is taken. A feature subset is `npm run verify:flow -- --features login-guards,auth-onboarding`. Carousels that need real Whisper still need `CLOUDFLARE_API_TOKEN`; the default `verify:flow` path does not call paid APIs.

## Doctor

All of these are read-only:

```sh
lsof -nP -iTCP:3100 -sTCP:LISTEN                    # empty before verify:flow; otherwise pick another port
node -e 'const v=require("util").parseEnv(require("fs").readFileSync(".dev.vars","utf8"));for(const[k,x]of Object.entries(v))console.log(k,"len="+x.length)'
ls "/Applications/Google Chrome.app"                  # macOS: verify:flow drives installed Chrome
google-chrome --version                                # Linux Cloud Agent: playwright-core channel chrome
docker info --format "{{.ServerVersion}}"              # the media container needs a running engine (OrbStack, Docker Desktop, or Docker Engine)
npx wrangler whoami --json | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(j.accounts.some(a=>a.id==="32967fffa44c1d38bc86ab6e4e419edb")?"YK Labs ok":"NO YK Labs")'
infisical --version                                   # only for env:pull and env:check without --skip=infisical
```

## Drive

Run only what the change touched. Each feature file's frontmatter lists its source `paths:` and the `run:` command that verifies it; the README's `paths:` are shared and touch everything.

- `npm run verify:affected -- --list` maps the branch's changed files (against the merge base with `origin/HEAD`, or `--base <ref>`) to features and prints the plan; without `--list` it runs it. The verify:flow features merge into one `--features` run. Files in no feature are listed: if one is user-facing, map it.
- `npm run verify:flow -- --features carousels,takes` runs only the blocks those features need. Sign-up and onboarding always run; each skipped block prints `(skipped) <name>`. Ids: `login-guards`, `brand`, `landing`, `auth-onboarding`, `tiktok`, `meta`, `publish`, `calendar`, `carousels`, `takes`, `media-library`, `analytics`, `replies`.
- After a failure, don't start another full run to test a fix. Rerun with `--features` for the failing feature, or add `--keep`: the dev server and the fakes stay up on the run's state after a failure, with the user's login printed, until Ctrl-C.
- To read a verify run's D1 by hand, add `--persist-to .wrangler/verify/run-<id>` to a `wrangler d1 execute --local` command; the features' commands without it read the `npm run dev` state.
- The run ends with a timing table: wall seconds, checks, and the time spent reading D1/R2, polling and in fixed sleeps, per section.

- **Web flow:** `npm run verify:flow`. It runs 396 checks: guards, brand head tags and static assets, joining the waitlist from the landing page twice (one lowercased D1 row, one confirmation email), sign-up with the emailed code, the About you, Brand and Connect steps, TikTok connect against the fake server with the background import and covers in local R2, Instagram and Facebook Page connect against the fake Meta server (cancel, nothing shared, two accounts in one login, the 17-digit Instagram id kept intact) with the import of their posts, covers and snapshots, the `/analytics` page and its cover route, managing connected accounts there (disconnect with token revoke, the last-TikTok block, reconnect), the app sidebar at desktop and phone widths, the composer from the content calendar (a photo and a video dropped at once with their D1 rows, R2 bytes and the video's poster, accounts greyed with their reasons and picked again when the video goes, a TikTok Direct Post with every audited setting in its account's tab, one account's own caption checked in each job, a Reel to Instagram and the Page fetched from the signed URL, with covers (a frame on All, TikTok's own frame, a photo for Instagram) and a trial reel checked at each fake, the poster in the calendar, three photos reordered by keyboard and drag and cropped to 1:1 as a carousel and a Page multi-photo post, and a too-long Reel greyed out; the signed media route and the part route's guards), a three-photo Instagram carousel posted as a headless client would (its files in D1 in order, each slide fetched from its signed URL), video to carousel against the fake Apify server, the local ffmpeg container and real Whisper (picker, the Style picker by keyboard and mouse and a style made in its New style dialog, with an instruction and a reference image, reaching the first draft's request and a later Make slides draft, Convert opening the first carousel's editor on the video's prep step, conversion to ready, a failed conversion and Try again from that editor, the ranged asset route, the transcript and its SRT, storyboard sheets, the first carousel draft written by Glendy's tool loop through the fake AI server (an outline, slides in html layers with no photo, a render of a slide and of the whole carousel in a local Chrome kept in R2, the run saved as a conversation, cache reads), the loading screen mid-build and Glendy's panel as a live chat of the conversation, the carousel editor on that draft with the layer stack and its reordering, each edit checked as a D1 revision, undo and redo, no frame timeline with no photo from the video selected, Write another version and the phone sheets with tap-to-Layer, photo layers from Uploads seeded in D1 and local R2 (click to add with its toast and Undo, the which-slide dialog, Pick a moment and Use this moment inside the layer, Replace from Uploads and from the video, drag to add and drop to swap, then resize from a corner and a side, turn, and crop mode from a double-click, Enter and the Crop button), Export rendered in a local Chrome standing in for Browser Run with the zip and its JPEGs checked in D1, R2 and against the editor's own drawing, Share's Post tab posting that carousel through the fake Meta server (a chip per connected account with its reason when it can't post, the jobs in D1 with their slides in order, the CAROUSEL the fake saw fetching each slide and the Facebook Page's multi-photo post of the same slides, a refused post and Try again, Instagram off at 9:16 and back at 4:5), Remove captions on frame photo layers from Pick a moment through the fake AI server with its failed, working, reloaded, done, Undo, Original and No captions, hold and cancel states, retry and delete), slide takes in a slide's focus room through the fake AI server (an open ask making 3, a refined take, a failed take written again, Use this version as one undoable `slide.replace`, and the Tree view) and from the editor's chat (an ask naming no slide, one slide and its View edits, and two slides each finishing a round), both login methods, the password-replacement block, Turnstile, CSRF and the rate limit. It reads each emailed code from the dev server log and checks D1 and R2 straight from the run's local state files. Pass looks like `PASS: 390 checks` and exit 0. With `VERIFY_APIFY_URL` set to a real TikTok video or Instagram Reel it converts that post through real Apify instead (a different count, not remeasured since the boards revert; see `features/carousels.md`). Run it at most once a minute (the code-send limit). Each run starts on a fresh state, so a rerun needs no reset; a run with `VERIFY_STATE` pointed at a used state fails at Convert with `not_a_video`, because the earlier run's Delete removed the shared post's video.
- **Styles:** `npm run verify:styles`. See `features/styles.md`. Pass looks like `verify-styles passed: 105 checks` and exit 0.
- **Live TikTok:** manual, with the human. Follow the prerequisites in `features/tiktok.md` in order before connecting a real account.
- **Live Meta (Instagram, Facebook Pages):** manual, with the human. Follow `features/meta.md`.
- **Env CLI:** see `features/env-cli.md`. The safe journeys are `env:pull`, `env:pull:prod` up to its prompt, `env:push:prod -- --dry-run`, and `env:check`.

- **Cloudflare migration CLI:** see [cloudflare-migration.md](features/cloudflare-migration.md). Use local fixtures. Remote writes are limited to an explicitly approved YATB staging run. Production cutover has its own approval.

## Evidence

Write logs to `${TMPDIR%/}/glendy-verify/<timestamp>/`, outside the repo. Cleanup never deletes this folder.

```sh
EV="${TMPDIR%/}/glendy-verify/$(date +%Y%m%d-%H%M%S)"; mkdir -p "$EV"
npm run -s verify:flow > "$EV/verify-flow.log" 2>&1; echo "exit=$?"
npm run -s env:check -- --skip=infisical > "$EV/env-check.log" 2>&1; echo "exit=$?"
```

`verify:flow` checks behavior, not looks. `VERIFY_SHOTS=<dir> npm run verify:flow` also saves full-page screenshots at 1280px, and 390px phone captures (`<name>-390.png`) for most screens. They cover landing, signup, login, the three onboarding steps, `/analytics` and its accounts sheet, the `/carousels` states, the composer states, and the Privacy and Terms pages. For a styling change, capture each touched screen at 1280px and 390px on the base branch and on the change, using one local DB, and compare them side by side. A second Playwright run against the DB that `verify:flow` seeded has two limits. Sending a code within a minute of the flow hits the rate limit. The fake TikTok server keeps tokens in memory, so after a restart the TikTok form in the composer shows the reconnect error instead of creator info.

A proof shows the command, its exit code, and the observed end state: the `✓` lines, D1 rows checked by the harness, and the key names and modes of files written. A dry run counts only after you confirm it did not change the target. For `env:push:prod -- --dry-run`, that means the output says `wrangler secret bulk was not called` and `wrangler secret list` shows the same names afterwards.

## Cleanup

- `verify:flow` kills its own dev server group. Confirm with `lsof -nP -iTCP:3100 -sTCP:LISTEN`, which should print nothing. If you started `npm run dev` yourself, stop that PID only.
- Remove the `.dev.vars` you created, unless it is the user's own working copy: `rm -f .dev.vars`. If you set the user's copy aside at launch, put it back: `cp "$TMPDIR/devvars.before-verify" .dev.vars`.
- Leave `.wrangler/` alone. It is gitignored local state. `verify:flow` keeps its newest `.wrangler/verify/run-<id>/` for a look after a failure and removes older ones itself.
- After `--keep`, press Ctrl-C in that run; it stops its own dev server and fakes.
- Keep `$EV`.

## Proof it works

To verify the full cloud flow, use a Cloud Agent VM with Docker, Node 22, Infisical CLI, Chrome, and the saved YATB Glendy `dev:/` token.

1. `node scripts/cloud-dev-vars.ts` writes `.dev.vars` from Infisical `dev` (key names only). Overrides: `BETTER_AUTH_URL` host `localhost`, `APIFY_API_ORIGIN` host `api.apify.com`, empty `AI_GATEWAY_BASE_URL`.
2. `.cursor/start.sh` → `GLENDY_CLOUD_REAL_ENV=1` `scripts/run-glendy`. App on `http://localhost:3000/`.
3. Browser: landing → `/signup` → emailed code from the Vite log → onboarding → `/posts`.
4. One real AI Gateway call and one real Apify `GET /v2/users/me` (status codes only).
5. `npm run verify:flow -- --features login-guards,auth-onboarding` on a fake `.dev.vars` copy — unpaid, deterministic.

TikTok/Meta OAuth in Infisical `dev` does not redirect to localhost. Stripe is `sk_test`. Turnstile keys in Infisical `dev` are Cloudflare test keys.

![Landing](../../../.cursor/proof/landing.png)
![Sign up](../../../.cursor/proof/signup.png)
![Posts after onboarding](../../../.cursor/proof/posts.png)
