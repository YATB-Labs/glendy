# Teams

`npm run verify:team [-- <out-dir>]` starts its own `vite dev` on port 3193 (`VERIFY_PORT`) on a fresh local state with the
fake `.dev.vars` and billing on. It needs installed Chrome. Design: [team-membership.md](../design/team-membership.md).

## What it checks

- The only owner of a team can't leave it.
- An invite's email has a link. The page it opens can't be framed, cached or passed on as a referrer.
- Someone without an account signs in with the emailed code, gives a name and lands in the team, with no onboarding.
- A resent invite ends the old link, and a used one says so. Another account sees the address masked.
- Someone with their own team joins from the switcher, and switches back. The menu works on the icon rail and by keyboard.
- A member can't invite, change roles or open billing, and learns who can. `/billing?brand=` switches the team.
- An admin can't change the owner or make one.
- An owner transfers the team and becomes a member. Someone removed loses the team with their next request.
- Over MCP: `list_members`, `invite_member`, `list_my_invites`, `accept_invite`, `set_active_brand` and `list_brands`.
  `get_billing` refuses a member, and the web app keeps its own active team.
- An owner renames the team, on a desktop and a phone. The switcher and the open page show the new name at once and after
  a reload. The server refuses the same request from a member, for another brand and with a blank name.
- `rename_brand` renames over MCP, refuses a member, and `list_brands` has the new name.
- On a phone, in English and Arabic, nothing scrolls sideways.

Google sign-in from an invite needs a real Google login, so check that by hand.
