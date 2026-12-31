// Who is in a brand, what each role may do, and how long its name may be. Shared by the server's checks and the app.

export const ROLES = ['owner', 'admin', 'member'] as const
export type Role = (typeof ROLES)[number]

export const INVITE_STATUSES = ['pending', 'accepted', 'declined', 'revoked'] as const

export const INVITE_TTL_MS = 7 * 86_400_000
export const BRAND_NAME_MAX = 80
/** How many emails one invite form or call takes. */
export const MAX_INVITE_EMAILS = 20

/** Owners and admins manage members, invites, billing and the brand's name. */
export const canManage = (role: Role) => role !== 'member'
export const MANAGERS = ROLES.filter(canManage)

/** The roles someone may give: an owner any, an admin any but owner. */
export const grantable = (role: Role): readonly Role[] => (role === 'owner' ? ROLES : role === 'admin' ? ['admin', 'member'] : [])

/** Whether someone may change, remove or revoke a person or an invite that holds `role`. */
export const mayManage = (actor: Role, role: Role) => grantable(actor).includes(role)

// A page collapses spaces, and wraps a name in invisible direction marks that a copy can pick up.
const asShown = (name: string) => name.replace(/[\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()

/** Whether someone typed or pasted the team's name, as the page shows it. */
export const isTeamName = (typed: string, name: string) => asShown(typed) === asShown(name)

/** An invite's page in the app. The secret is in the query, which analytics drops from every URL. */
export const invitePath = (token: string) => `/invite?token=${token}`
