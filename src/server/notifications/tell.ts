// What each type of notification says. A feature reads its own data for this, as it is when the message is sent.
import type { NotificationType } from '#/lib/notifications'
import { tellAccessRequests, tellGuestComments } from '#/server/videos/notifications'

export type Told = {
  headline: string
  /** Who did or said what. Often typed by people outside the team, so whatever shows them must not make links of them. */
  entries: { who: string; address?: string; where?: string; words: string | null }[]
  /** The button, and the page of the app it opens. */
  action: string
  path: string
  /** The page of the app where someone turns this email off. */
  settingsPath: string
  /** Fine print of the email. */
  note?: string
}

/** Null: nothing is left to tell, because it was deleted or answered meanwhile. */
export const TELL: Record<NotificationType, (about: { subjectId: string; itemIds: string[] }) => Promise<Told | null>> = {
  video_guest_comment: tellGuestComments,
  video_access_request: tellAccessRequests,
}
