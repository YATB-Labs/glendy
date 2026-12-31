# Sign-up, email code and onboarding

A new visitor creates an account with email and password, proves the email with a 6-digit code, sees the welcome story, and completes four onboarding steps (About you, Brand, Connect accounts, Connect your AI agent) before the app opens.

## Sub-features

- Sign-up form at `/signup` with a Turnstile widget.
- Email code step. The code arrives through the `EMAIL` binding, which is simulated locally and prints to the dev server log as `Subject: Verify your email: 123456`.
- The welcome story at `/onboarding/welcome` ([onboarding-story.md](../onboarding-story.md)): eight animated screens with Continue and Back, and no Skip. `/onboarding` sends a user there, to the screen they last saw, until they finish it, and every later step sends them back to it. The last screen goes to `/onboarding/you`. A finished user who opens it is sent to `/accounts`, or to `/mcp` with no agent connected.
- Onboarding at `/onboarding/you`, `/onboarding/brand`, `/onboarding/connect` and `/onboarding/agent`. About you saves to `profile` (name, use case, where they heard about Glendy), Brand to `brand`, and Connect is optional ([tiktok.md](tiktok.md)). An Instagram or TikTok card with more than one selection to offer opens a permission picker first (view posts, publish posts, and for Instagram manage comments while `COMMENT_AUTO_REPLY_ENABLED` is on); with one it links straight to the platform. See [meta.md](meta.md). A badge above Back and Skip asks "Do I have to connect my account?" (`src/components/why-connect.tsx`). Hovering it, a tap or Enter opens what connecting is for. Its comment auto-reply row shows only when the options hold `replies`, so it follows the user's PostHog flag as the picker does. `/onboarding` resumes at the first thing not finished (`onboardingStatus` in `src/server/onboarding-progress.ts`), and a later step can't be opened early. With a brand saved that is Connect, until the user presses Skip for now or Continue there or has an account connected. Then it is the agent step, and once an agent is verified, `/onboarding/start`.
- While `LOOPS_API_KEY` is set, About you ends with a checked box that offers tips and product updates by email. Continue saves it to `profile.product_updates` and, after the response, adds the user to Loops (`src/server/loops.ts`). Unchecked, they are never added, and an existing contact is unsubscribed. The weekday cron (15:00 UTC) sends Loops the event `agent_not_connected` for people who signed up 2 to 7 days ago, want updates and never connected an agent (`reportUnconnected`). verify:flow runs it against `scripts/fake-loops.ts` on :3106.
- The last step, `/onboarding/agent`, holds the app back until an agent has called the `verify_connection` tool ([mcp.md](mcp.md)). `finishOnboarding` checks it on the server and answers `no_agent` without one. Its Continue opens `/onboarding/start`, a page outside the step count with the first-session prompt, whose own Continue finishes onboarding. Without a connected agent that page goes back to `/onboarding/agent`. If Continue finds the brand, profile, or verified agent gone, it returns that code, logs `reason`, and sends the creator to the missing step. The agent case is the production one: after `/onboarding/start` loads, the client can revoke the grant with `POST /api/oauth/revoke`, and Continue then returns `no_agent`. A user on the agent step can open the OAuth consent page; an earlier step sends them back to onboarding. A user who finished onboarding is never held back, even with no agent connected.
- Signing up again with an existing email signs the user in and keeps the original password.

## How to get to it (user POV)

Open `/`, choose sign up, fill in name, email and password, enter the emailed code, go through the welcome story, answer About you, name the brand, connect a TikTok account or skip, connect your AI agent, and press Continue there and on the first-session prompt. You land on `/mcp`, the page for connecting an agent. Returning users land on `/accounts` while an agent is connected, and on `/mcp` otherwise.

## Driving it with verify:flow

`npm run verify:flow` drives this whole journey in headless Chrome with a fresh `verify+<timestamp>@example.com` user. The proof is in the `✓` lines under the sign-up and onboarding sections (the story shows first, a reload and a second browser open it on the screen last seen, and its last screen lands on About you), the D1 profile-row check, and the final `PASS: <n> checks` line.

## Gotchas

- Every script that signs up a new user must finish the story before it fills in About you. Use `finishWelcomeStory` in `scripts/verify-harness.ts`.
- After the Connect step, call `finishWithAgent` from the same file. It signs an agent in through the real OAuth pages and calls `verify_connection`.
- The harness serves on the `BETTER_AUTH_URL` port with `--strictPort`. If another checkout holds that port, point `BETTER_AUTH_URL` at a free one.
- The OTP limiter allows 5 code sends per minute per IP and path. Back-to-back runs within a minute can hit a 429 early.
- `.dev.vars` values may be single-quoted (`env:pull` writes `KEY='value'`). Read them with `node:util` `parseEnv`, never with a regex.
