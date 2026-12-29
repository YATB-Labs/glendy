// The emails that bring people outside the team to a video's link. They go to any address, with words the sender typed, so
// each sender has a daily limit, and a lower one for the same address.
import { and, eq, gt, isNull, lt, lte, ne, or, sql } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { videoInviteEmail, videoShare, videoSharePerson } from '#/server/db/schema'
import { sendVideoInviteEmail } from '#/server/email'
import { actorRow } from '#/server/team/invites'
import { personName } from '#/server/team/members'

const DAY_MS = 86_400_000
const MAX_A_DAY = 50
const MAX_TO_ONE_A_DAY = 3

/** `no_access`: the video was closed to them, or its link replaced, before their turn. */
export type NotEmailed = { email: string; error: 'rate_limited' | 'send_failed' | 'no_access' }

/** `asked` are those of `to` who asked for access. */
type Invited = { videoId: string; title: string; url: string; token: string; to: string[]; asked: string[]; message?: string }

/** Emails the link to each address, and gives back those it could not email. Someone counts as emailed only after the email went out. */
export async function emailInvites(actor: { userId: string }, { videoId, title, url, token, to, asked, message }: Invited): Promise<NotEmailed[]> {
  if (to.length === 0) return []
  const sender = await actorRow(actor.userId)
  if (!sender) throw new Error('No such user')
  const dayAgo = new Date(Date.now() - DAY_MS)
  const mine = eq(videoInviteEmail.sentByUserId, actor.userId)
  await db.delete(videoInviteEmail).where(and(mine, lte(videoInviteEmail.createdAt, dayAgo)))
  const sent = (toOne?: string) => db.$count(videoInviteEmail, and(mine, gt(videoInviteEmail.createdAt, dayAgo), toOne === undefined ? undefined : eq(videoInviteEmail.email, toOne)))

  const notEmailed: NotEmailed[] = []
  for (const email of to) {
    const now = new Date()
    // Asked again for each one, because a long list takes a while to send.
    const theirs = and(
      eq(videoSharePerson.videoId, videoId),
      eq(videoSharePerson.email, email),
      eq(videoShare.token, token),
      ne(videoShare.access, 'team'),
      or(isNull(videoShare.offAt), gt(videoShare.offAt, now)),
    )
    // One statement counts and takes the place, so that calls at the same time can't pass the limits together.
    const [counted] = await db
      .insert(videoInviteEmail)
      .select(
        db
          .select({
            id: sql<string>`${crypto.randomUUID()}`.as('id'),
            sentByUserId: sql<string>`${actor.userId}`.as('sent_by_user_id'),
            email: videoSharePerson.email,
            createdAt: sql<Date>`${now.getTime()}`.as('created_at'),
          })
          .from(videoSharePerson)
          .innerJoin(videoShare, eq(videoShare.videoId, videoSharePerson.videoId))
          .where(and(theirs, lt(sent(), MAX_A_DAY), lt(sent(email), MAX_TO_ONE_A_DAY))),
      )
      .returning({ id: videoInviteEmail.id })
    if (!counted) {
      const open = await db.select({ email: videoSharePerson.email }).from(videoSharePerson).innerJoin(videoShare, eq(videoShare.videoId, videoSharePerson.videoId)).where(theirs).get()
      notEmailed.push({ email, error: open ? 'rate_limited' : 'no_access' })
      continue
    }
    // What the email says about who the link works for, as it is now.
    const share = await db.select({ access: videoShare.access }).from(videoShare).where(eq(videoShare.videoId, videoId)).get()
    try {
      await sendVideoInviteEmail(email, { title, sender: { name: personName(sender), email: sender.email }, message: message || null, url, onlyInvited: share?.access !== 'link', asked: asked.includes(email) })
    } catch (error) {
      console.error('Video invite email failed', { error: String(error) })
      notEmailed.push({ email, error: 'send_failed' })
      continue
    }
    // Not when the link was replaced in the meantime: what went out is the old one.
    const sameLink = sql`(select ${videoShare.token} from ${videoShare} where ${videoShare.videoId} = ${videoId}) = ${token}`
    await db.update(videoSharePerson).set({ emailedAt: new Date() }).where(and(eq(videoSharePerson.videoId, videoId), eq(videoSharePerson.email, email), sameLink))
  }
  return notEmailed
}
