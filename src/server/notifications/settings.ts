// Which notifications someone in a team gets by email, which everyone chooses for themselves, and where the team's are posted.
import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { NOTIFICATION_TYPES, NOTIFICATIONS, type NotificationType } from '#/lib/notifications'
import { canManage, type Role } from '#/lib/team'
import { ownedBrand, type BrandActor } from '#/server/brands'
import { db } from '#/server/db/client'
import { notificationEmail, notificationWebhook, notificationWebhookType } from '#/server/db/schema'
import { flagEnabledForUser } from '#/server/feature-flags'

const NOT_FOUND = { ok: false, error: 'not_found' } as const

export const notificationSettingsInput = z.object({ brandId: z.string().min(1).optional().describe('Brand id. Omit to use the active brand.') })

/** The types someone with this role hears about, in the features that they have. */
export async function typesFor(userId: string, role: Role): Promise<NotificationType[]> {
  const theirs = NOTIFICATION_TYPES.filter((type) => canManage(role) || !NOTIFICATIONS[type].managersOnly)
  const on = await Promise.all(theirs.map((type) => NOTIFICATIONS[type].flag).map((flag) => !flag || flagEnabledForUser(flag, userId)))
  return theirs.filter((_, i) => on[i])
}

/** The webhooks of a team, and which of these types each gets. Of the address, only its hint. */
export async function readWebhooks(brandId: string, types: NotificationType[]) {
  const [webhooks, on] = await db.batch([
    db
      .select({ id: notificationWebhook.id, name: notificationWebhook.name, hint: notificationWebhook.hint, failedAt: notificationWebhook.failedAt })
      .from(notificationWebhook)
      .where(eq(notificationWebhook.brandId, brandId))
      .orderBy(asc(notificationWebhook.createdAt), asc(notificationWebhook.id)),
    db
      .select({ webhookId: notificationWebhookType.webhookId, type: notificationWebhookType.type })
      .from(notificationWebhookType)
      .innerJoin(notificationWebhook, eq(notificationWebhook.id, notificationWebhookType.webhookId))
      .where(eq(notificationWebhook.brandId, brandId)),
  ])
  return webhooks.map((webhook) => ({ ...webhook, types: types.map((type) => ({ type, enabled: on.some((row) => row.webhookId === webhook.id && row.type === type) })) }))
}

/** `webhooks` is null for someone who may not manage them. */
export async function getNotificationSettings(actor: BrandActor, input: z.infer<typeof notificationSettingsInput>) {
  const team = await ownedBrand(actor, input.brandId)
  if (!team) return NOT_FOUND
  const [types, rows] = await Promise.all([
    typesFor(actor.userId, team.role),
    db.select({ type: notificationEmail.type, enabled: notificationEmail.enabled }).from(notificationEmail).where(and(eq(notificationEmail.brandId, team.id), eq(notificationEmail.userId, actor.userId))),
  ])
  return {
    ok: true,
    brandId: team.id,
    brandName: team.name,
    emails: types.map((type) => ({ type, enabled: rows.find((row) => row.type === type)?.enabled ?? true })),
    webhooks: canManage(team.role) ? await readWebhooks(team.id, types) : null,
  } as const
}

export const setNotificationEmailInput = notificationSettingsInput.extend({ type: z.enum(NOTIFICATION_TYPES), enabled: z.boolean() })

/** Turns one type of email on or off for the actor in one team. */
export async function setNotificationEmail(actor: BrandActor, { brandId, type, enabled }: z.infer<typeof setNotificationEmailInput>) {
  const team = await ownedBrand(actor, brandId)
  if (!team) return NOT_FOUND
  if (!(await typesFor(actor.userId, team.role)).includes(type)) return { ok: false, error: 'not_available' } as const
  await db
    .insert(notificationEmail)
    .values({ brandId: team.id, userId: actor.userId, type, enabled })
    .onConflictDoUpdate({ target: [notificationEmail.brandId, notificationEmail.userId, notificationEmail.type], set: { enabled, updatedAt: new Date() } })
  return getNotificationSettings(actor, { brandId: team.id })
}
