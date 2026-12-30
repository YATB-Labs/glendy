# Passwords

`npm run verify:password [-- <out-dir>]` starts its own `vite dev` on port 3195 (`VERIFY_PORT`) on a fresh local state with
the fake `.dev.vars`. It needs installed Chrome. It reads each reset link from the email file that the dev server's log names.

## What it checks

- `/forgot-password` answers the same for an unknown address, which gets no email. Asking again and again is stopped.
- The link's page can't be framed. It refuses two passwords that differ, and one shorter than sign-up allows.
- A reset ends every session: the browser that was signed in goes to `/login`. The old password is refused and the new one works.
- A reset disconnects a connected AI agent: its next call gets a 401, and logging in opens `/mcp`. Changing a password in `/account` keeps it connected.
- Each saved password sends the owner an email with a link to `/forgot-password`. The password chosen at sign-up sends none.
- A used, replaced or expired link says so and offers a new one, also when it ends while its page is open.
- `/account` refuses a wrong current password. The right one logs the other browser out and keeps this one signed in.
- An account without a password sets one with no code just after signing in. Later, the server refuses until an emailed code confirms them.
- The link's secret is in neither the database nor the server's log.
- In Arabic on a phone, nothing scrolls sideways.

## Gotchas

- The run makes an account without a password by deleting its credential row in D1, and ages the session, the account and the link there too.
- Google sign-in needs a real Google login, so check that one by hand.
- Asking for a link is limited to 5 a minute per IP address and per email, so run it at most once a minute on the same state.
