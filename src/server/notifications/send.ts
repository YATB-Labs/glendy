// Tells teams what happened, by what ./record.ts wrote (docs/design/notifications.md). The five-minute cron runs this, and
// so does an operation whose type doesn't wait.
import { env } from 'cloudflare:workers'
import { and, asc, eq, exists, isNull, lt, lte, min, ne, sql } from 'drizzle-orm'
import { NOTIFICATIONS, type NotificationType } from '#/lib/notifications'
import { db } from '#/server/db/client'
import { brandMember, notificationDelivery, notificationEmail, notificationEvent, user } from '#/server/db/schema'
import { sendNotificationEmail } from '#/server/email'
import { flagEnabledForUser } from '#/server/feature-flags'
import { TELL } from './tell'

const MINUTE = 60_000
const KEEP_MS = 7 * 24 * 60 * MINUTE
/** The most one run takes on, because D1 allows a Worker 1,000 queries. The rest goes with the next. */
const MAX_BATCHES = 20
const MAX_SENDS = 50
/** The first retry comes after 5 minutes, and each waits twice as long as the one before: about 10 hours in all. */
const MAX_ATTEMPTS = 8

type Receivers = Map<string, { email: string }>

/** Who hears about a type in this team now: those who may, who have its flag, and who didn't turn it off. */
async function receiversOf(type: NotificationType, brandId: string): Promise<Receivers> {
  const { flag, managersOnly } = NOTIFICATIONS[type]
  const members = await db
    .select({ userId: user.id, email: user.email, enabled: notificationEmail.enabled })
    .from(brandMember)
    .innerJoin(user, and(eq(user.id, brandMember.userId), eq(user.emailVerified, true)))
    .leftJoin(notificationEmail, and(eq(notificationEmail.brandId, brandMember.brandId), eq(notificationEmail.userId, brandMember.userId), eq(notificationEmail.type, type)))
    .where(and(eq(brandMember.brandId, brandId), managersOnly ? ne(brandMember.role, 'member') : undefined))
  const wanted = members.filter(({ enabled }) => enabled !== false)
  const able = await Promise.all(wanted.map(({ userId }) => !flag || flagEnabledForUser(flag, userId)))
  return new Map(wanted.filter((_, i) => able[i]).map(({ userId, email }) => [`email:${userId}`, { email }]))
}

/** Sends everything that is due, of one team or of all. What fails is tried again later, and one failure holds up nothing else. */
export async function sendNotifications({ brandId, now = Date.now() }: { brandId?: string; now?: number } = {}) {
  const asked = new Map<string, Promise<Receivers>>()
  const receivers = (type: NotificationType, team: string) => {
    const key = `${type}/${team}`
    if (!asked.has(key)) asked.set(key, receiversOf(type, team))
    return asked.get(key)!
  }
  const inTeam = brandId ? eq(notificationEvent.brandId, brandId) : undefined

  const due = await db
    .select({ brandId: notificationEvent.brandId, type: notificationEvent.type, subjectId: notificationEvent.subjectId })
    .from(notificationEvent)
    .where(and(isNull(notificationEvent.batchId), inTeam))
    .groupBy(notificationEvent.brandId, notificationEvent.type, notificationEvent.subjectId)
    .having(sql`${min(notificationEvent.dueAt)} <= ${now}`)
    .orderBy(asc(min(notificationEvent.dueAt)))
    .limit(MAX_BATCHES)
  await Promise.all(due.map((about) => receivers(about.type, about.brandId).then((found) => batch(about, [...found.keys()], now)).catch((error) => failed(about.type, error))))

  const ofTeam = db.select({ one: sql`1` }).from(notificationEvent).where(and(eq(notificationEvent.batchId, notificationDelivery.batchId), inTeam))
  const waiting = await db
    .select({ batchId: notificationDelivery.batchId, receiver: notificationDelivery.receiver })
    .from(notificationDelivery)
    .where(and(lte(notificationDelivery.nextAt, new Date(now)), brandId ? exists(ofTeam) : undefined))
    .orderBy(asc(notificationDelivery.nextAt))
    .limit(MAX_SENDS)
  await Promise.all([...new Set(waiting.map((row) => row.batchId))].map((batchId) => deliver(batchId, waiting.filter((row) => row.batchId === batchId).map((row) => row.receiver), receivers, now)))

  if (brandId) return
  await db.batch([
    db.delete(notificationEvent).where(lt(notificationEvent.createdAt, new Date(now - KEEP_MS))),
    db.delete(notificationDelivery).where(lt(notificationDelivery.createdAt, new Date(now - KEEP_MS))),
  ])
}

const failed = (type: NotificationType, error: unknown) => console.error('Notification failed', { type, error: String(error) })

/** Puts the events about one thing together, for the people who hear of them. Of two runs at once, one finds them. */
async function batch({ brandId, type, subjectId }: { brandId: string; type: NotificationType; subjectId: string }, receivers: string[], now: number) {
  const batchId = crypto.randomUUID()
  const taken = db.select({ one: sql`1` }).from(notificationEvent).where(eq(notificationEvent.batchId, batchId))
  const at = sql<Date>`${now}`
  await db.batch([
    db
      .update(notificationEvent)
      .set({ batchId })
      .where(and(isNull(notificationEvent.batchId), eq(notificationEvent.brandId, brandId), eq(notificationEvent.type, type), eq(notificationEvent.subjectId, subjectId))),
    db.insert(notificationDelivery).select(
      db
        .select({ batchId: sql<string>`${batchId}`.as('batch_id'), receiver: sql<string>`value`.as('receiver'), attempts: sql<number>`0`.as('attempts'), nextAt: at.as('next_at'), createdAt: at.as('created_at') })
        .from(sql`json_each(${JSON.stringify(receivers)})`)
        .where(exists(taken)),
    ),
  ])
}

async function deliver(batchId: string, to: string[], receivers: (type: NotificationType, brandId: string) => Promise<Receivers>, now: number) {
  const events = await db.select().from(notificationEvent).where(eq(notificationEvent.batchId, batchId))
  // The team is gone, and its events with it.
  if (events.length === 0) return void (await db.delete(notificationDelivery).where(eq(notificationDelivery.batchId, batchId)))
  const [{ type, brandId, subjectId }] = events
  try {
    const [told, found] = await Promise.all([TELL[type]({ subjectId, itemIds: events.map((event) => event.itemId) }), receivers(type, brandId)])
    await Promise.all(
      to.map(async (receiver) => {
        const row = and(eq(notificationDelivery.batchId, batchId), eq(notificationDelivery.receiver, receiver))
        const [claimed] = await db
          .update(notificationDelivery)
          .set({ attempts: sql`${notificationDelivery.attempts} + 1`, nextAt: sql`${now} + (${5 * MINUTE} << ${notificationDelivery.attempts})` })
          .where(and(row, lte(notificationDelivery.nextAt, new Date(now))))
          .returning({ attempts: notificationDelivery.attempts })
        if (!claimed) return
        const address = found.get(receiver)
        try {
          // Someone who left the team or turned it off since hears nothing.
          if (told && address) await sendNotificationEmail(address.email, { ...told, url: new URL(`/login?${new URLSearchParams({ next: told.path })}`, env.BETTER_AUTH_URL).toString() })
        } catch (error) {
          failed(type, error)
          if (claimed.attempts < MAX_ATTEMPTS) return
        }
        await db.update(notificationDelivery).set({ nextAt: null }).where(row)
      }),
    )
  } catch (error) {
    failed(type, error)
  }
}
