// Who may open a video's link, and what they may do there. Shared by the server's checks and the app.

/** Who a video's link opens for: only the team, also the people added by email, or anyone who has it. */
export const SHARE_ACCESS = ['team', 'invited', 'link'] as const
export type ShareAccess = (typeof SHARE_ACCESS)[number]

export const SHARE_ROLES = ['view', 'comment'] as const
export type ShareRole = (typeof SHARE_ROLES)[number]

type Share = { access: ShareAccess; linkRole: ShareRole; offAt: Date | null }

/** Whether the link is off for everyone outside the team. */
export const linkOff = ({ offAt }: Pick<Share, 'offAt'>, now = Date.now()) => offAt !== null && offAt.getTime() <= now

/** What someone outside the team may do. `invitedAs` is their role if they were added by email and proved the address. */
export function guestRole(share: Share, invitedAs: ShareRole | undefined, now = Date.now()): { ok: true; role: ShareRole } | { ok: false; error: 'link_off' | 'no_access' } {
  if (linkOff(share, now)) return { ok: false, error: 'link_off' }
  if (share.access === 'link') return { ok: true, role: invitedAs === 'comment' ? 'comment' : share.linkRole }
  if (share.access === 'invited' && invitedAs) return { ok: true, role: invitedAs }
  return { ok: false, error: 'no_access' }
}

/** The page behind the link. The secret is in the query, which analytics drops from every URL. */
export const watchPath = (token: string) => `/watch?link=${token}`

/** A file's address for whoever the link lets in. */
export const throughLink = (path: string, token: string) => `${path}?${new URLSearchParams({ link: token })}`
