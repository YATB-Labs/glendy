---
paths:
  - 'src/server/team/**'
  - 'src/server/brands.ts'
  - 'src/server/mcp/team-tools.ts'
  - 'src/components/team/**'
  - 'src/lib/team.ts'
  - 'src/lib/oauth-redirect.ts'
  - 'src/routes/invite.tsx'
  - 'src/routes/_app/team.tsx'
  - 'src/routes/_app/billing.tsx'
  - 'scripts/verify-team.ts'
run:
  - npx vitest run src/server/team
  - npm run verify:team
---

# Teams: members, roles, invites, the name, deleting and the team switcher

Who is in a brand and what they may do: the Team page, the emailed invite and its page at `/invite`, the switcher at the top of the sidebar, where owners and admins rename the team and owners delete it, and all but the delete over MCP.

Proof: the unit tests run every role against every change, the last-owner rule with two owners stepping down at once, each state of an invite, the migration on old data, and for a delete every plan status, the tokens it revokes and what each table keeps. `verify:team` drives four people in Chrome, and checks that the open role list fits a phone in Russian, its longest language.

Details: [docs/verify/team.md](../../../../docs/verify/team.md)
