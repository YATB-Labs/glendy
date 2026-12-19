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
  - 'src/start.ts'
  - 'src/router.tsx'
  - 'src/routes/__root.tsx'
  - 'src/components/ui.tsx'
  - 'src/styles.css'
  - 'wrangler.jsonc'
  - 'vite.config.ts'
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

| Feature | File | Harness |
| --- | --- | --- |
| Sign-up, email code and onboarding | [auth-onboarding.md](auth-onboarding.md) | `npm run verify:flow` |
| Login (password and email code) and route guards | [login-guards.md](login-guards.md) | `npm run verify:flow` |
| Landing page at `/`: hero, how it works demos, the showcase, founder letter, CTAs | [landing.md](landing.md) | `npm run verify:landing` |
| Favicon, manifest, OG/Twitter tags, mascot logo | [brand.md](brand.md) | `npm run verify:flow` |
| TikTok connect, background import of profile and posts, covers in R2 | [tiktok.md](tiktok.md) | `npm run verify:flow` (fake TikTok), manual live run through `dev.glendy.ai` |
| Instagram and Facebook Page connect through Meta's Unified Login | [meta.md](meta.md) | `npm run verify:flow` (fake Meta), manual live run through `dev.glendy.ai` |
| Analytics page: accounts, newest posts with metrics, covers from R2, managing connected accounts, and the app sidebar around it | [analytics.md](analytics.md) | `npm run verify:flow`, manual run through `dev.glendy.ai` |
| Billing: prepaid carousels, Stripe Checkout in the Glendy Stripe sandbox, the webhook, the charge on each new carousel | [billing.md](billing.md) | `npm run verify:billing` |
| Content calendar at `/calendar`: month, week and list of every post made through glendy, filters in the URL, a post's sheet with Try again, the phone layout | [calendar.md](calendar.md) | `npm run verify:flow` |
| PostHog pageviews, identity, and browser and Worker errors | [posthog.md](posthog.md) | Local Worker and Chrome |
| Publishing: media upload, publish jobs, the PUBLISH Workflow | [publish.md](publish.md) | `npm run verify:flow` |
| Comment auto-replies (PostHog `comment-auto-reply`): access, rules, signed webhooks, public and private replies, caps, activity | [replies.md](replies.md) | `npm run verify:flow` and a local Worker with PostHog |
| Video to carousel: list, picker, progress, ready and failed pages, transcript and SRT, storyboards, the asset and sheet routes, the first draft, and the carousel editor | [carousels.md](carousels.md) | `npm run verify:flow` (fake Apify), or `VERIFY_APIFY_URL=… npm run verify:flow` (real Apify) |
| Slide takes: the focus room, chat asks, Rounds and Tree, Try again, Use this version and Undo | [takes.md](takes.md) | `npm run verify:flow` (fake AI) |
| Media library: the Uploads page and the editor's Uploads tab, naming and search, sort and used filter, rename, download, delete, and the tray that makes a carousel | [media-library.md](media-library.md) | `npm run verify:mcp-uploads`; manual: local Worker, real AI Gateway, Playwright; `verify:flow` covers photo layers from seeded uploads |
| MCP style writes: `create_style`, `create_starter_styles`, `update_style`, `delete_style` (MCP only) | [mcp.md](mcp.md) | `npm run verify:mcp-styles` (local Worker) |
| MCP image tools: `get_photo` and `get_style` returning resized MCP `image` blocks | [mcp-images.md](mcp-images.md) | `npm run verify:mcp-images` |
| Frame import across carousels: `import_frames`, `list_carousels`, the board chat's same-brand reads, and the editor's Carousels panel | [frame-import.md](frame-import.md) | `npm run verify:import-frames` (local Worker) |
| Carousel Styles: library, create and edit, inspiration carousels and the viewer, reference slide upload, reorder and delete | [styles.md](styles.md) | `npm run verify:styles` |
| MCP Analytics in PostHog: tool calls, errors, intent, model, sessions, tool listings, and handshakes from `/api/mcp` | [mcp-analytics.md](mcp-analytics.md) | `npm run verify:mcp-analytics` (local Worker and capture receiver) |
| MCP local file uploads: `request_media_upload` -> curl PUT to a signed Glendy URL -> `finalize_media_upload` (MCP only) | [mcp-local-uploads.md](mcp-local-uploads.md) | `npm run verify:mcp-local-uploads` (local Worker) |
| MCP Server: Streamable HTTP `/api/mcp`, OAuth 2.1, quotas, `upload_media`, `get_frame`, and board-chat tool parity | [mcp.md](mcp.md) | `npx vitest run src/server/mcp src/server/library/upload-media.test.ts src/server/carousel/tools.test.ts src/server/carousel/preview.test.ts` + live `/api/mcp` HTTP calls |
| Env sync with Infisical (`env:pull`, `env:pull:prod`, `env:push:prod`, `env:check`) | [env-cli.md](env-cli.md) | shell |
| Cloudflare migration config and copy commands | [cloudflare-migration.md](cloudflare-migration.md) | Local Wrangler and rclone fixtures |

Not mapped yet: Google sign-in. It needs a real OAuth client in `.dev.vars` and a Google test user, so `verify:flow` only checks that the button is shown or hidden to match `.dev.vars`.
