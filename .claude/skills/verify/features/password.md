---
paths:
  - 'src/server/password.ts'
  - 'src/server/password-functions.ts'
  - 'src/server/turnstile.ts'
  - 'src/server/email.ts'
  - 'src/lib/password.ts'
  - 'src/components/password-fields.tsx'
  - 'src/components/auth-forms.tsx'
  - 'src/routes/forgot-password.tsx'
  - 'src/routes/reset-password.tsx'
  - 'src/routes/_app/account.tsx'
  - 'scripts/verify-password.ts'
run:
  - npx vitest run src/server/password.test.ts
  - npm run verify:password
---

# Passwords: reset by email, change, and set a first one

Forgot password at `/forgot-password`, the emailed link's page at `/reset-password`, and the password card at `/account`.

Proof: an unknown address gets the same answer and no email. A link works once, for an hour, until a newer one replaces it, and its secret is saved only as a hash. A reset ends every session and disconnects every AI agent. A change needs the current password, ends every other session and keeps the agents. Each one emails the owner. An account without a password sets one after a recent sign-in, or an emailed code.

Details: [docs/verify/password.md](../../../../docs/verify/password.md)
