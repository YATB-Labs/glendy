---
paths:
  - 'src/routes/onboarding/**'
  - 'src/routes/_guest/signup.tsx'
  - 'src/server/onboarding.ts'
  - 'src/server/profile.ts'
  - 'src/server/brands.ts'
  - 'src/server/email.ts'
  - 'src/components/onboarding.tsx'
  - 'src/components/auth-forms.tsx'
  - 'src/lib/auth-client.ts'
run:
  - npm run verify:flow -- --features auth-onboarding
---

# Sign-up, email code and onboarding

Sign-up with email and password, a 6-digit email code, then About you, Brand and Connect.

Proof: No account row exists until the code is entered. Each step resumes after a reload and blocks skipping ahead, and finishing lands the user on `/mcp`.

Details: [docs/verify/auth-onboarding.md](../../../../docs/verify/auth-onboarding.md)
