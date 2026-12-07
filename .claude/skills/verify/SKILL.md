---
name: verify
description: Drive Glendy (TanStack Start on a local Cloudflare Worker) the way a user does and capture proof. Covers the web auth and onboarding flow and TikTok connect, import and covers, and video to carousel through `npm run verify:flow` (headless Chrome against a fake TikTok), a manual live TikTok run through the dev.glendy.ai tunnel, and the Infisical env CLI (`npm run env:*`). Use after changing auth, onboarding, video to carousel (`/carousels`, `src/server/carousel/`), styles (`/styles`, `src/server/styles/`), routing guards, TikTok or Meta connect, TikTok sync, publishing (`/publish`, `src/server/publish/`), brand assets or head tags, `.dev.vars` handling, `scripts/env.ts`, or `scripts/cloudflare-migration.ts`.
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
   - With Infisical access: `npm run env:pull`. This needs `infisical login` or `INFISICAL_TOKEN`.
   - Without it, build the file from the example with fresh secrets, and point the port at a free one (3100 below). The example already points TikTok at the fake server that `verify:flow` starts:

     ```sh
     umask 077 && SECRET="$(openssl rand -base64 32)" TOKEN_KEY="$(openssl rand -base64 32)" node -e '
     const fs=require("fs");let s=fs.readFileSync(".dev.vars.example","utf8");
     s=s.replace(/^BETTER_AUTH_SECRET=.*$/m,"BETTER_AUTH_SECRET="+process.env.SECRET).replace(/^TOKEN_ENCRYPTION_KEY=.*$/m,"TOKEN_ENCRYPTION_KEY="+process.env.TOKEN_KEY).replace(/^BETTER_AUTH_URL=.*$/m,"BETTER_AUTH_URL=http://localhost:3100");
     fs.writeFileSync(".dev.vars",s,{mode:0o600})'
     ```

   - If `.dev.vars` is the user's working copy (for example pointed at the tunnel), copy it aside first (`cp .dev.vars "$TMPDIR/devvars.before-verify"`) and put it back during cleanup.

3. `npm run db:migrate:local`, then `npm run starters:r2` once (local R2 copies of the starter styles' slides, which the draft model reads). Ready when every migration under `drizzle/` shows `✅` (or it reports none to apply). State lives in this checkout's `.wrangler/`, so checkouts don't share data.

`verify:flow` starts and stops its own `vite dev` on the `BETTER_AUTH_URL` port with `--strictPort`. Don't start `npm run dev` on that port first. For manual driving, `npm run dev -- --port 3100 --strictPort` is ready when it prints `Local:   http://localhost:3100/`. The port must match `BETTER_AUTH_URL`, because Better Auth rejects other origins. `scripts/run-glendy` does all of this for manual driving: it starts OrbStack (the video-to-carousel ffmpeg container needs a running Docker engine), makes a fake-server `.dev.vars` when there is none, migrates, starts the fakes `.dev.vars` points at and `vite dev`, and stops them on Ctrl-C.

## Doctor

All of these are read-only:

```sh
lsof -nP -iTCP:3100 -sTCP:LISTEN                    # empty before verify:flow; otherwise pick another port
node -e 'const v=require("util").parseEnv(require("fs").readFileSync(".dev.vars","utf8"));for(const[k,x]of Object.entries(v))console.log(k,"len="+x.length)'
ls "/Applications/Google Chrome.app"                  # verify:flow drives installed Chrome
docker info --format "{{.ServerVersion}}"              # the media container needs a running engine (OrbStack or Docker Desktop)
npx wrangler whoami --json | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(j.accounts.some(a=>a.id==="32967fffa44c1d38bc86ab6e4e419edb")?"YK Labs ok":"NO YK Labs")'
infisical --version                                   # only for env:pull and env:check without --skip=infisical
```

## Drive

- **Web flow:** `npm run verify:flow`. It runs 391 checks: guards, brand head tags and static assets, joining the waitlist from the landing page twice (one lowercased D1 row, one confirmation email), sign-up with the emailed code, the About you, Brand and Connect steps, TikTok connect against the fake server with the background import and covers in local R2, Instagram and Facebook Page connect against the fake Meta server (cancel, nothing shared, two accounts in one login, the 17-digit Instagram id kept intact) with the import of their posts, covers and snapshots, the `/analytics` page and its cover route, managing connected accounts there (disconnect with token revoke, reconnect), the app sidebar at desktop and phone widths, uploading a video and a photo on `/publish` (D1 row, R2 bytes, the signed media route and the part route's guards), a TikTok Direct Post with every audited setting, an Instagram Reel and photo and a Facebook Page photo and video fetched from the signed URL, video to carousel against the fake Apify server, the local ffmpeg container and real Whisper (picker, the multi-select Styles picker by keyboard and mouse and a style made in its New style dialog and previewed from its row (quick look, all details, Add and Remove, ArrowRight, and the phone bottom sheet), with an instruction and a reference image, reaching the first draft's brief and a later Make slides draft, Convert landing on the board with the video's prep step and the processing step in Glendy's chat, Glendy's create_carousel step and its line, the carousel appearing on the board's canvas once its task starts, a carousel dragged by its header to a saved spot that survives a reload and opened by double-click, conversion to ready, a failed conversion and Try again on the board as the same turn's next attempt, Convert in three styles drafting three carousels at once as three tasks of one turn, @ tags in the board's message box with All carousels editing each carousel in its own edit task and the editor's Undo stepping back through Glendy's edit, click and shift-click on the canvas tagging slides and carousels next to an @ tag and saving them as refs, alternates (Add alternate in the editor as an unselected slide in its slot, stacked faded on the canvas, tagged with a click, Use this swapping the selected flags, Undo in the editor, and Delete slide promoting the alternate), stitching (New carousel from slides tagged on the canvas, and a slide dragged onto another carousel's slide copied in as an alternate, with a carousel dragged by its header still moving), the ranged asset route, the transcript and its SRT, storyboard sheets, the first carousel draft written by Glendy's tool loop through the fake AI server (an outline, slides in html layers with no photo and person placeholders, a render of a slide and of the whole carousel in a local Chrome kept in R2, the run saved as its task's messages, cache reads), a failed task run again from its editor, the loading screen mid-build and Glendy's panel as a live chat of that carousel's task alone, the carousel editor on that draft with each edit checked as a D1 revision, undo and redo, Use this moment, a photo uploaded with Image and another dropped on the slide (an image layer over the background, a `photo` row with origin `upload` and its bytes in R2, a drag and Undo), Write another version and the phone sheets, Export rendered in a local Chrome standing in for Browser Run with the zip and its JPEGs checked in D1, R2 and against the editor's own drawing, Save as style from the title menu (a new style with one image per slide from the carousel under deterministic R2 keys, shown on its style page, then a partial add to a style one short of full), zero or many sources (one click showing one video alone and replacing it, Select multiple numbering the picks from the video shown, kept by a reload and turned off down to the first pick, ⌘-click and a touch long press turning it on, two videos picked and one removed in the picker, Convert 2 videos making one board whose turn processes each as its own step and whose board and draft requests carry both source headers, Start from scratch making a board with no sources from the creator's words, and a second video that fails to download taken off with Remove and continue, which finishes the turn, then two videos added to that board with + Video, one removed by its chip, and the next message processing the other), Remove captions through the fake AI server with its failed, working, reloaded, done, Undo, Original and No captions, hold and cancel states, retry and delete), both login methods, the password-replacement block, a second user who skips the connect step (the empty states on Posts, Publish, Video to carousel and Auto replies, then connecting an account later and disconnecting it as the brand's last), Turnstile, CSRF and the rate limit. It reads each emailed code from the dev server log and checks D1 and R2 with `wrangler`. Pass looks like `PASS: 391 checks` and exit 0. With `VERIFY_APIFY_URL` set to a real TikTok video or Instagram Reel it converts that post through real Apify instead (256 checks, without the zero-or-many-sources flows; see `features/carousels.md`). Run it at most once a minute (the code-send limit). A rerun against the same `.wrangler/state` fails at Convert with `not_a_video`, because the first run's Delete removed the shared post's video; move `.wrangler/state` aside and migrate again first.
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

`verify:flow` checks behavior, not looks. `VERIFY_SHOTS=<dir> npm run verify:flow` also saves full-page screenshots at 1280px, and 390px phone captures (`<name>-390.png`) for most screens. They cover landing, signup, login, the three onboarding steps, `/analytics` and its accounts sheet, the `/carousels` states, the `/publish` states, and the Privacy and Terms pages. `VERIFY_VIDEO=<dir>` records the main page there as one 1280×720 webm, and stamps each line of output with the video's time (`[812.4s] Carousel editor`), so a PR can cut the clip of the flow it changed with `ffmpeg -ss <start> -to <end>`. For a styling change, capture each touched screen at 1280px and 390px on the base branch and on the change, using one local DB, and compare them side by side. A second Playwright run against the DB that `verify:flow` seeded has two limits. Sending a code within a minute of the flow hits the rate limit. The fake TikTok server keeps tokens in memory, so after a restart the TikTok form on `/publish` shows the reconnect error instead of creator info.

A proof shows the command, its exit code, and the observed end state: the `✓` lines, D1 rows checked by the harness, and the key names and modes of files written. A dry run counts only after you confirm it did not change the target. For `env:push:prod -- --dry-run`, that means the output says `wrangler secret bulk was not called` and `wrangler secret list` shows the same names afterwards.

## Cleanup

- `verify:flow` kills its own dev server group. Confirm with `lsof -nP -iTCP:3100 -sTCP:LISTEN`, which should print nothing. If you started `npm run dev` yourself, stop that PID only.
- Remove the `.dev.vars` you created, unless it is the user's own working copy: `rm -f .dev.vars`. If you set the user's copy aside at launch, put it back: `cp "$TMPDIR/devvars.before-verify" .dev.vars`.
- Leave `.wrangler/` alone. It is gitignored local D1 state, and a later `db:migrate:local` reuses it.
- Keep `$EV`.
