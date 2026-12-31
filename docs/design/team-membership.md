# Team membership

How several people share a brand (GE-90). The app calls a brand and its people a team. The code, the database and MCP
say brand.

A brand has many people, each with one role. A person can be in many brands.

## Roles

| Action | Owner | Admin | Member |
| --- | --- | --- | --- |
| Use the app and MCP: posts, carousels, styles, uploads, connected accounts | Yes | Yes | Yes |
| See who is in the team, and leave it | Yes | Yes | Yes |
| Invite, resend, revoke, and see pending invites | Yes | Yes | No |
| Change or remove admins and members | Yes | Yes | No |
| Rename the brand | Yes | Yes | No |
| Make, change or remove an owner, and answer for an owner's invite | Yes | No | No |
| Delete the brand | Yes | No | No |
| See and manage billing and the image wallet | Yes | Yes | No |

Admins can't touch owners, so an admin can't promote themselves and take over. A brand always has an owner. To transfer
one, an owner makes someone else an owner in their place, in one step, or invites their email as owner.

`src/lib/team.ts` holds these rules for the server and the app.

## Access

`src/server/brands.ts` has the only checks:

- `requireBrand(userId, brandId)` returns the brand with the actor's role, or nothing.
- `requireManager(userId, brandId)` is for owners and admins.
- `memberOf(userId)` is the condition for a query that joins `brand`.

Someone outside the brand gets `not_found`, so an ID doesn't leak that the brand exists. Someone inside with too low a
role gets `forbidden`. The role is read from D1 on every request, never from the session.

`brand.owner_user_id` says who made the brand, and grants nothing. ESLint blocks reading it outside `brands.ts`. The
column stays because SQLite can't drop it without rebuilding `brand`, which on D1 deletes every row that refers to it.

## Data

Migration `0100_team_membership.sql` adds `brand_member`, `brand_invite` and `brand_billing_customer`. These rules are
triggers, because two requests at once would both pass a check in code:

- A new brand gets its creator as an owner. This also covers the version that is still live during the deploy.
- No update or delete can leave a brand without an owner. The operations return it as `last_owner`.
- A user row can't be deleted while a brand with other people depends on it (`shared_brand`): they are in the brand, made
  it, or started its plan, a top-up or an image, or commented on a video. The app has no way to delete an account. When someone asks for it by
  email, take them out of their shared brands and delete their `user` row, which also deletes the brands that nobody else
  is in. If that is refused, their work is still in a shared brand. Then delete their other brands and their `session`,
  `account`, `profile` and `mcp_oauth_grant` rows, and replace the name and email on their `user` row.

## Invites

An invite is for one email and lasts 7 days. Its link is `/invite?token=…`. D1 has only the token's hash. The secret is
in the query because analytics drops queries from every URL. `src/server.ts` also gives the page `no-referrer`,
`no-store` and `frame-ancestors 'none'`.

- The link shows the invite. To join, the signed-in account must have the invited email, verified. Another account sees
  the address masked.
- A signed-out person signs in with a code sent to that email, or with Google. The same step makes an account if there
  is none. They give a name, skip onboarding and land in the team.
- Someone with an account can also accept from the team switcher or over MCP.
- One invite is open per email and brand. Inviting again or resending replaces the link.
- Invites share `AUTH_LIMITER`: 30 emails a minute for each sender.

Someone who signs up without the link goes through onboarding, makes their own team, and finds the invite in the switcher.

## Active team

The web app keeps the active brand in the cookie `glendy_active_brand`. An agent keeps its own on its MCP grant, set with
`set_active_brand`, so switching in the browser doesn't move an agent in the middle of a task. Both check membership on
each request and fall back to the brand the person joined first. A `brandId` in a call always wins. A metered call keeps the brand it
was admitted for (`onlyBrandId`), so it is refused, not moved, when the person leaves in the middle of it. A page sends the
brand it was loaded with when it saves, so a switch in another tab can't move the write.

`/billing?brand=…`, from an email or Stripe, switches the web app to that brand.

## MCP

`src/server/mcp/team-tools.ts` runs the same operations as the web app. `list_brands` has `role` and `active`. The tools
are `set_active_brand`, `rename_brand`, `list_members`, `invite_member`, `list_invites`, `resend_invite`, `revoke_invite`,
`change_member_role`, `transfer_brand`, `remove_member`, `list_my_invites`, `accept_invite`, `decline_invite`, and, while billing is on,
`get_billing` and `create_billing_portal_link`.

They use no MCP calls, so a brand at its limit can still fix that. MCP analytics record only their outcome, because
their arguments and answers hold emails and billing links.

## Renaming

Owners and admins rename a brand from the team switcher or with `rename_brand`. Both run `renameBrand`. A name is unique,
ignoring case, among the brands one person made.

Links, invites, cookies and MCP use the brand's id, so none of them break. Emails and Slack
alerts already sent keep the old name. An invite's page and a resent invite show the new one. The name on an existing
Stripe customer is not updated.

## Deleting

An owner deletes a brand from the team switcher, after typing its name. `deleteBrand` in `src/server/team/delete.ts` does
it. There is no MCP tool, so an agent can't delete a team.

It is a real delete, with no way back. Every table that belongs to a brand already cascades from `brand`, and nothing in
the schema has a deleted flag. With a flag, every query, cron and webhook would need to check it, and one that didn't
could still publish for the brand.

**A paid plan blocks it.** The owner first cancels in Stripe's portal. glendy never cancels or refunds by itself. It reads
the plan from Stripe first, so a change made there a moment ago counts, and deletes nothing while Stripe doesn't answer.

| Stripe status | Delete |
| --- | --- |
| `active`, `trialing` | Blocked, unless the plan is set to end with its period: then nothing more is charged |
| `past_due`, `unpaid`, `paused`, `incomplete` | Blocked, because Stripe can still charge |
| `canceled`, `incomplete_expired`, no plan | Allowed |

What happens to each thing a brand has:

| What | On delete |
| --- | --- |
| Members, invites, styles, carousels, uploads, videos with their guest links and comments, posts, schedules, auto-reply rules and activity, OAuth states | Rows cascade |
| Connected accounts | Rows and stored tokens cascade. Each grant is revoked at its platform, unless another brand depends on it |
| Imported posts and metrics of those accounts | Stay, as after Disconnect: they belong to the account, which other brands can share. `pruneYoutubeData` deletes YouTube's within a day |
| Scheduled and running posts | The rows are gone, so nothing starts. A running one stops before its next call to the platform |
| Files in R2 (`brands/{id}/`, `staging/{id}/`) and vectors in `ASSET_INDEX` | `BrandCleanupWorkflow` deletes them a minute later. A day after that it deletes the files that running work saved late, and every vector again |
| Other running Workflows (exports, edits, analyses, replies, syncs) | They find no row and end |
| An agent's grant | Stays, because it is the person's. Its active brand is cleared, and it falls back to their first brand |
| Subscriptions, wallet ledger, top-ups, call counts, image generations | Stay, as records of payments and use. The prompts of the images are cleared |
| Stripe customer | Stays in Stripe, with its invoices |
| Money in the image wallet | Lost. The dialog says so |

Everyone in the brand lands on the brand they joined first of those left. Someone with none is sent to the onboarding
step that makes one.

`deleteBrand` starts the cleanup before it deletes the brand, so a failure can't leave files behind without one. The
cleanup waits a minute and does nothing if the brand is still there.

`delete.test.ts` fails when a new table with a `brand_id` doesn't cascade, so decide there what happens to it. A new R2
prefix for a brand's files goes under `brands/{id}/`.

## Billing

- **One Stripe customer for each brand.** Stripe's portal shows everything a customer has, so a customer that several
  brands share would show an admin of one brand the invoices of another. The migration gives a user's old customer to
  their brand when they have exactly one. A plan on an older shared customer keeps running, and only the person who set
  it up can open its portal or change it (`payer_only`).
- **One image wallet for each brand.** Everyone in it spends it, and owners and admins fill it. The migration moves a
  user's balance to the first brand they made.
- **Free calls stay per person**: 100 a week, shared over their brands without a plan.
- **Everyone in a brand with the plan has a paid seat**: $20 a month each, with unlimited MCP calls there. The seats follow
  the members by themselves (`src/server/billing/seats.ts`).
- A transfer doesn't change the card. The old one is charged until someone changes it in the portal.

## Known limits

- A signed file link that was already handed out works until it expires.
- Invites that a removed or demoted person sent stay open. Owners and admins see who sent each one and can revoke it.
- A Stripe Checkout that was open when the brand was deleted can still be paid. The Slack alert shows the brand as
  deleted. Refund it in Stripe, and cancel the subscription if it was for a plan.
- Nobody gets an email when their team is deleted.
- If a platform doesn't answer the revoke, the grant stays there until the person removes glendy in the platform's settings.
- A board that a removed person has open still hears that it changed, but not what changed.

## Decisions

Thomas decided on 2026-12-29: the Team page (variant 1), the limit on admins, 7-day invites bound to an email, inviting an
owner by email, one wallet for each brand, and the word team. Making more teams from the switcher comes in a later PR.
