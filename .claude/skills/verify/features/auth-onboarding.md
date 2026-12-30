---
paths:
  - 'src/routes/onboarding/**'
  - 'src/routes/onboarding_.welcome.tsx'
  - 'src/routes/_guest/signup.tsx'
  - 'src/server/onboarding.ts'
  - 'src/server/onboarding-progress.ts'
  - 'src/server/profile.ts'
  - 'src/server/loops.ts'
  - 'scripts/fake-loops.ts'
  - 'src/server/brands.ts'
  - 'src/server/email.ts'
  - 'src/components/onboarding.tsx'
  - 'src/components/why-connect.tsx'
  - 'src/components/agent-handoff.tsx'
  - 'src/components/welcome-story.tsx'
  - 'src/components/welcome-agent.tsx'
  - 'src/components/welcome-scenes*.tsx'
  - 'src/components/welcome-demo.tsx'
  - 'src/lib/welcome-story.ts'
  - 'src/components/auth-forms.tsx'
  - 'src/lib/auth-client.ts'
run:
  - npm run verify:flow -- --features auth-onboarding
---

# Sign-up, email code and onboarding

Sign-up with email and password, a 6-digit email code, the welcome story, then About you, Brand, Connect accounts and Connect your AI agent, and the first-session prompt.

Proof: No account row exists until the code is entered. The welcome story shows first, resumes on the screen last seen, and must be finished before About you. Each step resumes after a reload and blocks skipping ahead, the product updates box starts checked and adds the user to Loops only when kept, the weekday cron reports them to Loops while they have no agent and stops once they do, the app stays closed until an agent calls `verify_connection`, Continue on the first-session prompt (`/onboarding/start`) after the client revokes the grant at `/api/oauth/revoke` returns to `/onboarding/agent`, and Continue once a new agent verifies lands the user on `/mcp`. A login link that carries an AI app's request goes on to the consent page for someone already signed in (`verify:mcp`).

Details: [docs/verify/auth-onboarding.md](../../../../docs/verify/auth-onboarding.md)
