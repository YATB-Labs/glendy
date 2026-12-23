---
paths:
  - 'src/routes/_app.tsx'
  - 'src/server/sidebar.ts'
  - 'src/components/changelog.tsx'
  - 'src/components/language-picker.tsx'
  - 'scripts/verify-sidebar.ts'
run:
  - npm run verify:sidebar
---

# App sidebar

The signed-in app's sidebar: its sections and icons, the icon rail it collapses to, and the cookie that remembers the choice.

Proof: `verify:sidebar` collapses it as a new user, moves between pages, reloads, leaves and returns, uses it by keyboard, in Spanish and on a phone, and measures the carousel board at 1024, 1280 and 1440px before and after.

Details: [docs/verify/sidebar.md](../../../../docs/verify/sidebar.md)
