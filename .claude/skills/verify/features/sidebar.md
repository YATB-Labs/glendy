---
paths:
  - 'src/routes/_app.tsx'
  - 'src/routes/_app/support.tsx'
  - 'src/server/sidebar.ts'
  - 'src/components/changelog.tsx'
  - 'src/components/account-menu.tsx'
  - 'src/components/language-picker.tsx'
  - 'scripts/verify-sidebar.ts'
run:
  - npm run verify:sidebar
---

# App sidebar and Support page

The signed-in app's sidebar: its sections and icons, the icon rail it collapses to, the cookie that remembers the choice, and the account menu with the languages and Log out. Also `/support`, its last entry, where users email the founder or book a call.

Proof: `verify:sidebar` collapses it as a new user, moves between pages, reloads, leaves and returns, uses it and the account menu by keyboard, in Spanish and on a phone, and measures the carousel board at 1024, 1280 and 1440px before and after. It also opens `/support` from the sidebar and checks its email and booking links in English, Spanish and Arabic, wide and on a phone.

Details: [docs/verify/sidebar.md](../../../../docs/verify/sidebar.md)
