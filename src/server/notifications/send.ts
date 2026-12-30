// Tells teams what happened, by what ./record.ts wrote (docs/design/notifications.md). The five-minute cron runs this, and
// so does an operation whose type doesn't wait.
import { env } from 'cloudflare:workers'
import { and, asc, eq, exists, inArray, isNull, lt, lte, min, ne, sql } from 'drizzle-orm'
import { NOTIFICATIONS, type NotificationType } from '#/lib/notifications'
import { db } from '#/server/db/client'
import { brand, brandMember, notificationDelivery, notificationEmail, notificationEvent, user } from '#/server/db/schema'
import { sendNotificationEmail } from '#/server/email'
import { flagForUser } from '#/server/feature-flags'
import { TELL } from './tell'

const MINUTE = 60_000
const KEEP_MS = 7 * 24 * 60 * MINUTE
/** The most one run takes on, because D1 allows a Worker 1,000 queries. The rest goes with the next. */
const MAX_BATCHES = 20
const MAX_SENDS = 50
/** The first retry comes after 5 minutes, and each waits twice as long as the one before: about 10 hours in all. */
const MAX_ATTEMPTS = 8
/** A receiver is this and a user's id. */
const EMAIL = 'email:'

/** Who may hear about a type in this team now and didn't turn it off for this subject, by receiver. Whether they have its flag is asked before each send. */
async function membersFor(type: NotificationType, brandId: string, subjectId: string) {
  const rows = await db
    .select({ userId: user.id, email: user.email, enabled: notificationEmail.enabled })
    .from(brandMember)
    .innerJoin(user, and(eq(user.id, brandMember.userId), eq(user.emailVerified, true)))
    .leftJoin(notificationEmail, and(eq(notificationEmail.brandId, brandMember.brandId), eq(notificationEmail.userId, brandMember.userId), eq(notificationEmail.type, type), eq(notificationEmail.subjectId, subjectId)))
    .where(and(eq(brandMember.brandId, brandId), NOTIFICATIONS[type].managersOnly ? ne(brandMember.role, 'member') : undefined))
  return new Map(rows.filter(({ enabled }) => enabled !== false).map(({ userId, email }) => [EMAIL + userId, email]))
}

/** Sends everything that is due, of one team or of all. What fails is tried again later, and one failure holds up nothing else. */
export async function sendNotifications({ brandId, now = Date.now() }: { brandId?: string; now?: number } = {}) {
  const inTeam = brandId ? eq(notificationEvent.brandId, brandId) : undefined

  const due = await db
    .select({ brandId: notificationEvent.brandId, type: notificationEvent.type, subjectId: notificationEvent.subjectId })
    .from(notificationEvent)
    .where(and(isNull(notificationEvent.batchId), inTeam))
    .groupBy(notificationEvent.brandId, notificationEvent.type, notificationEvent.subjectId)
    .having(sql`${min(notificationEvent.dueAt)} <= ${now}`)
    .orderBy(asc(min(notificationEvent.dueAt)))
    .limit(MAX_BATCHES)
  await Promise.all(due.map((about) => batch(about, now).catch((error) => failed(about.type, error))))

  const ofTeam = db.select({ one: sql`1` }).from(notificationEvent).where(and(eq(notificationEvent.batchId, notificationDelivery.batchId), inTeam))
  const waiting = await db
    .select({ batchId: notificationDelivery.batchId, receiver: notificationDelivery.receiver })
    .from(notificationDelivery)
    .where(and(lte(notificationDelivery.nextAt, new Date(now)), brandId ? exists(ofTeam) : undefined))
    .orderBy(asc(notificationDelivery.nextAt))
    .limit(MAX_SENDS)
  const receiversIn = (batchId: string) => waiting.filter((row) => row.batchId === batchId).map((row) => row.receiver)
  await Promise.all([...new Set(waiting.map((row) => row.batchId))].map((batchId) => deliver(batchId, receiversIn(batchId), now).catch((error) => failed(batchId, error))))

  if (brandId) return
  await db.batch([
    db.delete(notificationEvent).where(lt(notificationEvent.createdAt, new Date(now - KEEP_MS))),
    db.delete(notificationDelivery).where(lt(notificationDelivery.createdAt, new Date(now - KEEP_MS))),
  ])
}

const failed = (what: string, error: unknown) => console.error('Notification failed', { what, error: String(error) })

/** Puts the events about one thing together, for the people who hear of them. Of two runs at once, one finds them. */
async function batch({ brandId, type, subjectId }: { brandId: string; type: NotificationType; subjectId: string }, now: number) {
  const receivers = [...(await membersFor(type, brandId, subjectId)).keys()]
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

/** A page of the app, for someone who may have to log in first. */
const afterLogin = (path: string) => new URL(`/login?${new URLSearchParams({ next: path })}`, env.BETTER_AUTH_URL).toString()

async function deliver(batchId: string, to: string[], now: number) {
  const events = await db
    .select({ type: notificationEvent.type, brandId: notificationEvent.brandId, subjectId: notificationEvent.subjectId, itemId: notificationEvent.itemId, team: brand.name })
    .from(notificationEvent)
    .innerJoin(brand, eq(brand.id, notificationEvent.brandId))
    .where(eq(notificationEvent.batchId, batchId))
  // The team is gone, and its events with it.
  if (events.length === 0) return void (await db.delete(notificationDelivery).where(eq(notificationDelivery.batchId, batchId)))
  const [{ type, brandId, subjectId, team }] = events
  const { flag } = NOTIFICATIONS[type]
  const inBatch = eq(notificationDelivery.batchId, batchId)
  const claimed = await db
    .update(notificationDelivery)
    .set({ attempts: sql`${notificationDelivery.attempts} + 1`, nextAt: sql`${now} + (${5 * MINUTE} << ${notificationDelivery.attempts})` })
    .where(and(inBatch, inArray(notificationDelivery.receiver, to), lte(notificationDelivery.nextAt, new Date(now))))
    .returning({ receiver: notificationDelivery.receiver, attempts: notificationDelivery.attempts })
  if (claimed.length === 0) return
  const able = await Promise.all(claimed.map(({ receiver }) => !flag || flagForUser(flag, receiver.slice(EMAIL.length))))
  // Read last, so that someone who left the team or turned it off meanwhile hears nothing.
  const reading = Promise.all([membersFor(type, brandId, subjectId), TELL[type]({ subjectId, itemIds: events.map((event) => event.itemId) })])
  await Promise.all(
    claimed.map(async ({ receiver, attempts }, i) => {
      try {
        const [members, told] = await reading
        const address = members.get(receiver)
        if (told && address) {
          if (able[i] === undefined) throw new Error(`No answer about the flag ${flag}`)
          if (able[i]) await sendNotificationEmail(address, { ...told, team, url: afterLogin(told.path), settingsUrl: afterLogin(told.settingsPath) })
        }
      } catch (error) {
        failed(type, error)
        if (attempts < MAX_ATTEMPTS) return
      }
      await db.update(notificationDelivery).set({ nextAt: null }).where(and(inBatch, eq(notificationDelivery.receiver, receiver)))
    }),
  )
}
