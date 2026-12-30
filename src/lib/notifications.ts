// What a team can be told about (docs/design/notifications.md). A new type is an entry here, its words in
// src/server/notifications/tell.ts, its label in src/i18n/locales/en/notifications.ts, and a row in notification_type.
import type { PostHogFlag } from '#/server/feature-flags'

export const NOTIFICATION_TYPES = ['video_guest_comment', 'video_access_request'] as const
export type NotificationType = (typeof NOTIFICATION_TYPES)[number]

const MINUTE = 60_000

export const NOTIFICATIONS: Record<
  NotificationType,
  {
    /** Only people who have this flag are told, and see the switch. */
    flag?: PostHogFlag
    /** Only owners and admins are told. */
    managersOnly: boolean
    /** How long the first event about something waits for others, so that they make one message. 0: told at once. */
    waitMs: number
  }
> = {
  video_guest_comment: { flag: 'videoEditing', managersOnly: false, waitMs: 5 * MINUTE },
  video_access_request: { flag: 'videoEditing', managersOnly: true, waitMs: 0 },
}
