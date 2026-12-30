// The webhooks a team's notifications are posted to, such as a Slack channel. Its owners and admins manage them, and read
// them with their own settings (./settings.ts).
import { env } from 'cloudflare:workers'
import { and, count, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { NOTIFICATION_TYPES, NOTIFICATIONS, type NotificationType } from '#/lib/notifications'
import { siteConfig } from '#/lib/site'
import { canManage } from '#/lib/team'
import { ownedBrand, requireManager, type BrandActor } from '#/server/brands'
import { db } from '#/server/db/client'
import { notificationDelivery, notificationWebhook, notificationWebhookType } from '#/server/db/schema'
import { sha256Hex } from '#/server/mcp/oauth'
import { settingsUrl, WEBHOOK } from './send'
import { notificationSettingsInput, readWebhooks, typesFor } from './settings'
import { postMessage, sealAddress, webhookUrl } from './webhook'

const MAX_WEBHOOKS = 10
const refuse = <const E extends string>(error: E) => ({ ok: false, error }) as const

export const createNotificationWebhookInput = notificationSettingsInput.extend({
  url: z.string().trim().min(1).max(2000).describe('The webhook address: an incoming webhook of Slack, a webhook of a Discord channel, or any public https address that takes a JSON POST.'),
  name: z.string().trim().min(1).max(60).describe('What the team calls it, such as the channel: "#video-reviews".'),
  types: z.array(z.enum(NOTIFICATION_TYPES)).optional().describe('What to post there. Omit for everything that the whole team may hear about.'),
})

const one = async (brandId: string, id: string, types: NotificationType[]) => (await readWebhooks(brandId, types)).find((webhook) => webhook.id === id)

/** Saves an address once a first message arrived there. The same address again changes nothing and answers with what is there. */
export async function createNotificationWebhook(actor: BrandActor, { brandId, url: address, name, types }: z.infer<typeof createNotificationWebhookInput>) {
  const team = await ownedBrand(actor, brandId)
  if (!team) return refuse('not_found')
  if (!canManage(team.role)) return refuse('forbidden')
  const available = await typesFor(actor.userId, team.role)
  const chosen = types ?? available.filter((type) => !NOTIFICATIONS[type].managersOnly)
  if (available.length === 0 || chosen.some((type) => !available.includes(type))) return refuse('not_available')
  const url = webhookUrl(address)
  if (!url) return refuse('invalid_url')

  // Made from the address, so that a retry finds the first one.
  const id = `wh_${(await sha256Hex(`${team.id} ${url.href}`)).slice(0, 32)}`
  const before = await one(team.id, id, available)
  if (before) return { ok: true, webhook: before } as const
  const [{ total }] = await db.select({ total: count() }).from(notificationWebhook).where(eq(notificationWebhook.brandId, team.id))
  if (total >= MAX_WEBHOOKS) return refuse('too_many')
  if (!(await env.AUTH_LIMITER.limit({ key: `${actor.userId}:notification-webhook` })).success) return refuse('rate_limited')
  const arrived = await postMessage(url.href, {
    id: crypto.randomUUID(),
    type: 'webhook_connected',
    createdAt: new Date(),
    team: team.name,
    headline: `${siteConfig.name} posts notifications of ${team.name} here`,
    entries: [],
    action: 'Choose what is posted',
    url: settingsUrl(team.id),
  }).catch(() => false)
  if (!arrived) return refuse('not_delivered')

  // No two are sealed alike. So of two calls at once, only the one that saved the address chooses the types.
  const sealedUrl = await sealAddress(id, url)
  // Only the end of the host: the rest of it is the secret at some services.
  const site = url.hostname.split('.').slice(-2).join('.')
  await db.batch([
    db.insert(notificationWebhook).values({ id, brandId: team.id, name, sealedUrl, site }).onConflictDoNothing(),
    db.insert(notificationWebhookType).select(
      db
        .select({ webhookId: notificationWebhook.id, type: sql<NotificationType>`value`.as('type') })
        .from(notificationWebhook)
        .innerJoin(sql`json_each(${JSON.stringify(chosen)})`, sql`true`)
        .where(and(eq(notificationWebhook.id, id), eq(notificationWebhook.sealedUrl, sealedUrl))),
    ).onConflictDoNothing(),
  ])
  return { ok: true, webhook: (await one(team.id, id, available))! } as const
}

/** The webhook, for someone who may manage its team. */
async function managed(actor: BrandActor, webhookId: string) {
  const row = await db.select({ brandId: notificationWebhook.brandId }).from(notificationWebhook).where(eq(notificationWebhook.id, webhookId)).get()
  return row ? requireManager(actor.userId, row.brandId) : refuse('not_found')
}

export const deleteNotificationWebhookInput = z.object({ webhookId: z.string().min(1) })
export const setNotificationWebhookInput = deleteNotificationWebhookInput.extend({ type: z.enum(NOTIFICATION_TYPES), enabled: z.boolean() })

/** Turns one type on or off for a webhook. */
export async function setNotificationWebhook(actor: BrandActor, { webhookId, type, enabled }: z.infer<typeof setNotificationWebhookInput>) {
  const found = await managed(actor, webhookId)
  if (!found.ok) return found
  const available = await typesFor(actor.userId, found.brand.role)
  if (!available.includes(type)) return refuse('not_available')
  await (enabled
    ? db.insert(notificationWebhookType).values({ webhookId, type }).onConflictDoNothing()
    : db.delete(notificationWebhookType).where(and(eq(notificationWebhookType.webhookId, webhookId), eq(notificationWebhookType.type, type))))
  const webhook = await one(found.brand.id, webhookId, available)
  return webhook ? ({ ok: true, webhook } as const) : refuse('not_found')
}

/** Nothing is posted there from now on, including what is waiting. */
export async function deleteNotificationWebhook(actor: BrandActor, { webhookId }: z.infer<typeof deleteNotificationWebhookInput>) {
  const found = await managed(actor, webhookId)
  if (!found.ok) return found
  await db.batch([
    db.delete(notificationWebhook).where(eq(notificationWebhook.id, webhookId)),
    // The same address has the same id when it is added again.
    db.delete(notificationDelivery).where(eq(notificationDelivery.receiver, WEBHOOK + webhookId)),
  ])
  return { ok: true } as const
}
