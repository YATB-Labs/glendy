---
# A change to any of these paths runs the whole of verify:flow (scripts/verify.ts).
paths:
  - 'drizzle/**'
  - 'src/server/db/**'
  - 'src/server/auth.ts'
  - 'src/server/session.ts'
  - 'src/server/viewer.ts'
  - 'src/server/workflows.ts'
  - 'src/server/r2-response.ts'
  - 'src/server.ts'
  - 'src/server/cron.ts'
  - 'src/start.ts'
  - 'src/router.tsx'
  - 'src/routes/__root.tsx'
  - 'src/components/ui.tsx'
  - 'src/styles.css'
  - 'wrangler.jsonc'
  - 'vite.config.ts'
  - 'scripts/deploy-config.ts'
  - 'scripts/optional-secrets.ts'
  - 'package.json'
  - 'package-lock.json'
  - 'scripts/verify-flow.ts'
  - 'scripts/verify-harness.ts'
  - 'scripts/verify-state.ts'
  - 'scripts/verify-fake-dev-vars.ts'
  - 'scripts/starter-styles-r2.ts'
  - 'worker-configuration.d.ts'
run:
  - npm run verify:flow
---

# Glendy feature map

Each file here is one feature: `paths:` lists its source globs, and `run:` lists the commands that verify it. A `manual:` entry is a journey a run can't do unattended, with the reason. The paths above are shared: a change to one runs all of `verify:flow`. `npm run verify -- --list` prints the plan for a branch, and `scripts/verify-plan.test.ts` (in `npm run check`) fails when a verify script, an npm script or a path drifts from this map. Detail per feature: `docs/verify/<id>.md`.
