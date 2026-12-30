---
paths:
  - 'src/routes/_guest.tsx'
  - 'src/routes/_guest/**'
  - 'src/routes/_app.tsx'
  - 'src/routes/_app/brand.tsx'
  - 'src/lib/guard.ts'
  - 'src/lib/access.ts'
  - 'src/components/access.tsx'
  - 'src/server/turnstile.ts'
  - 'src/components/turnstile.tsx'
  - 'src/components/auth-forms.tsx'
  - 'src/lib/auth-client.ts'
run:
  - npm run verify:flow -- --features login-guards
---

# Login and route guards

Sign-in by password or emailed code, and the route guards in `src/lib/access.ts`.

Proof: Each kind of viewer lands in its area, plus Turnstile, CSRF and the code-send rate limit.

Details: [docs/verify/login-guards.md](../../../../docs/verify/login-guards.md)
