# Teams

`npm run verify:team [-- <out-dir>]` starts its own `vite dev` on port 3193 (`VERIFY_PORT`) on a fresh local state with the
fake `.dev.vars`, a fake Stripe and billing on. It needs installed Chrome. Design: [team-membership.md](../design/team-membership.md).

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
- Deleting a team asks for its name. A paid plan blocks it and leads to billing, and so
  does one that was just resumed at Stripe. A plan set to end doesn't. Nothing is deleted while Stripe doesn't answer.
- An admin and a member have no Delete team, and the server refuses their direct request, one for another brand, and one
  with the wrong name. MCP has no tool for it.
- After a delete, an owner without another team lands on the onboarding step that makes one, from every page, and the app
  opens again after it. Someone with another team lands there, in the app and over MCP.
- A deleted team leaves only payment and usage rows. The cron sends another team's due post, and not its own. Its files
  leave R2 after about two minutes: one until the cleanup starts, and one of retries for the search index, which local
  dev doesn't have.
- A paid plan has a seat for each member. An invite that waits is not a seat. Someone who joins adds one and someone removed
  takes one away, in the fake Stripe and in D1. When Stripe is down the team change still works, and the cron adds the seat
  and charges for the rest of the period. The invite dialog shows the bill beside the form: it counts each whole address, and
  only for a team whose plan is per member.
  The remove dialog says that the seat goes too, and `/billing` offers Subscribe at the member count and its price.
- On a phone, in English and Arabic, nothing scrolls sideways.

Unit tests cover revoking tokens and deleting search vectors, because the fake accounts have no real grant and Vectorize
only runs remotely.

Google sign-in from an invite needs a real Google login, so check that by hand.
