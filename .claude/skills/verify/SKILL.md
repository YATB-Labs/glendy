---
name: verify
description: Drive Glendy (TanStack Start on a local Cloudflare Worker) the way a user does and capture proof. Covers the web auth and onboarding flow through `npm run verify:flow` (headless Chrome) and the Infisical env CLI (`npm run env:*`). Use after changing auth, onboarding, routing guards, brand assets or head tags, `.dev.vars` handling, or `scripts/env.ts`.
---

# Verify Glendy

Two surfaces: the web app (sign-up, login, onboarding, guards) and the env CLI that syncs Infisical with `.dev.vars` and the Worker. `features/README.md` maps each feature to a journey.

## Hard rules

- Never print a secret value. Prove env work by key names and value lengths only. Don't `cat` `.dev.vars`.
- Never run `npm run env:push:prod` without `--dry-run`, `wrangler secret put|bulk|delete`, `wrangler deploy`, or `db:migrate:remote`. Those change production.
- Never kill a process you did not start. Other checkouts often hold port 3000.

## Launch

Run from the checkout under test.

1. `npm ci` if `node_modules` is missing.
2. Create `.dev.vars` (gitignored, mode 600):
   - With Infisical access: `npm run env:pull`. This needs `infisical login` or `INFISICAL_TOKEN`.
   - Without it, build the file from the example with a fresh secret, and point the port at a free one (3100 below):

     ```sh
     umask 077 && SECRET="$(openssl rand -base64 32)" node -e '
     const fs=require("fs");let s=fs.readFileSync(".dev.vars.example","utf8");
     s=s.replace(/^BETTER_AUTH_SECRET=.*$/m,"BETTER_AUTH_SECRET="+process.env.SECRET).replace(/^BETTER_AUTH_URL=.*$/m,"BETTER_AUTH_URL=http://localhost:3100");
     fs.writeFileSync(".dev.vars",s,{mode:0o600})'
     ```

3. `npm run db:migrate:local`. Ready when the table shows `0000_init.sql │ ✅`. State lives in this checkout's `.wrangler/`, so checkouts don't share data.

`verify:flow` starts and stops its own `vite dev` on the `BETTER_AUTH_URL` port with `--strictPort`. Don't start `npm run dev` on that port first. For manual driving, `npm run dev -- --port 3100 --strictPort` is ready when it prints `Local:   http://localhost:3100/`. The port must match `BETTER_AUTH_URL`, because Better Auth rejects other origins.

## Doctor

All of these are read-only:

```sh
lsof -nP -iTCP:3100 -sTCP:LISTEN                    # empty before verify:flow; otherwise pick another port
node -e 'const v=require("util").parseEnv(require("fs").readFileSync(".dev.vars","utf8"));for(const[k,x]of Object.entries(v))console.log(k,"len="+x.length)'
ls "/Applications/Google Chrome.app"                  # verify:flow drives installed Chrome
npx wrangler whoami --json | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(j.accounts.some(a=>a.id==="32967fffa44c1d38bc86ab6e4e419edb")?"YK Labs ok":"NO YK Labs")'
infisical --version                                   # only for env:pull and env:check without --skip=infisical
```

## Drive

- **Web flow:** `npm run verify:flow`. It runs 39 checks: guards, brand head tags and static assets, sign-up with the emailed code, onboarding, both login methods, the password-replacement block, Turnstile, CSRF and the rate limit. It reads each emailed code from the dev server log and checks D1 rows with `wrangler d1 execute`. Pass looks like `PASS: 39 checks` and exit 0.
- **Env CLI:** see `features/env-cli.md`. The safe journeys are `env:pull`, `env:pull:prod` up to its prompt, `env:push:prod -- --dry-run`, and `env:check`.

## Evidence

Write logs to `${TMPDIR%/}/glendy-verify/<timestamp>/`, outside the repo. Cleanup never deletes this folder.

```sh
EV="${TMPDIR%/}/glendy-verify/$(date +%Y%m%d-%H%M%S)"; mkdir -p "$EV"
npm run -s verify:flow > "$EV/verify-flow.log" 2>&1; echo "exit=$?"
npm run -s env:check -- --skip=infisical > "$EV/env-check.log" 2>&1; echo "exit=$?"
```

A proof shows the command, its exit code, and the observed end state: the `✓` lines, D1 rows checked by the harness, and the key names and modes of files written. A dry run counts only after you confirm it did not change the target. For `env:push:prod -- --dry-run`, that means the output says `wrangler secret bulk was not called` and `wrangler secret list` shows the same names afterwards.

## Cleanup

- `verify:flow` kills its own dev server group. Confirm with `lsof -nP -iTCP:3100 -sTCP:LISTEN`, which should print nothing. If you started `npm run dev` yourself, stop that PID only.
- Remove the `.dev.vars` you created, unless it is the user's own working copy: `rm -f .dev.vars`.
- Leave `.wrangler/` alone. It is gitignored local D1 state, and a later `db:migrate:local` reuses it.
- Keep `$EV`.
