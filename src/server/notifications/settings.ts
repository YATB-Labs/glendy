// Which notifications someone in a team gets about one video. Everyone chooses for themselves.
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { NOTIFICATION_TYPES, NOTIFICATIONS } from '#/lib/notifications'
import { canManage } from '#/lib/team'
import { requireBrand, type BrandActor } from '#/server/brands'
import { db } from '#/server/db/client'
import { notificationEmail } from '#/server/db/schema'
import { ownedVideo, videoIdInput } from '#/server/videos/videos'

const NOT_FOUND = { ok: false, error: 'not_found' } as const

/** The video, and the types that the actor hears about it. All types there are today are about a video. */
async function heardAbout(actor: BrandActor, videoId: string) {
  const video = await ownedVideo(actor, videoId)
  const team = video && (await requireBrand(actor.userId, video.brandId))
  if (!team) return null
  return { brandId: team.id, types: NOTIFICATION_TYPES.filter((type) => canManage(team.role) || !NOTIFICATIONS[type].managersOnly) }
}
type Heard = NonNullable<Awaited<ReturnType<typeof heardAbout>>>

async function settingsOf(actor: BrandActor, videoId: string, heard: Heard) {
  const rows = await db
    .select({ type: notificationEmail.type, enabled: notificationEmail.enabled })
    .from(notificationEmail)
    .where(and(eq(notificationEmail.brandId, heard.brandId), eq(notificationEmail.userId, actor.userId), eq(notificationEmail.subjectId, videoId)))
  return { ok: true, videoId, emails: heard.types.map((type) => ({ type, enabled: rows.find((row) => row.type === type)?.enabled ?? true })) } as const
}

export async function getNotificationSettings(actor: BrandActor, { videoId }: z.infer<typeof videoIdInput>) {
  const heard = await heardAbout(actor, videoId)
  return heard ? settingsOf(actor, videoId, heard) : NOT_FOUND
}

export const setNotificationEmailInput = videoIdInput.extend({ type: z.enum(NOTIFICATION_TYPES), enabled: z.boolean() })

/** Turns one type of email about a video on or off for the actor. */
export async function setNotificationEmail(actor: BrandActor, { videoId, type, enabled }: z.infer<typeof setNotificationEmailInput>) {
  const heard = await heardAbout(actor, videoId)
  if (!heard) return NOT_FOUND
  if (!heard.types.includes(type)) return { ok: false, error: 'not_available' } as const
  await db
    .insert(notificationEmail)
    .values({ brandId: heard.brandId, userId: actor.userId, type, subjectId: videoId, enabled })
    .onConflictDoUpdate({ target: [notificationEmail.brandId, notificationEmail.userId, notificationEmail.type, notificationEmail.subjectId], set: { enabled, updatedAt: new Date() } })
  return settingsOf(actor, videoId, heard)
}
