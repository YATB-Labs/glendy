// The emails that bring people outside the team to a video's link. They go to any address, with words the sender typed, so
// each sender has a daily limit, and a lower one for the same address.
import { and, eq, gt, lte, sql } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { videoInviteEmail, videoShare, videoSharePerson } from '#/server/db/schema'
import { sendVideoInviteEmail } from '#/server/email'
import { actorRow } from '#/server/team/invites'
import { personName } from '#/server/team/members'

const DAY_MS = 86_400_000
const MAX_A_DAY = 50
const MAX_TO_ONE_A_DAY = 3

export type NotEmailed = { email: string; error: 'rate_limited' | 'send_failed' }

type Invited = { videoId: string; title: string; url: string; token: string; onlyInvited: boolean; to: string[]; message?: string }

/** Emails the link to each address, and gives back those it could not email. Someone counts as emailed only after the email went out. */
export async function emailInvites(actor: { userId: string }, { videoId, title, url, token, onlyInvited, to, message }: Invited): Promise<NotEmailed[]> {
  if (to.length === 0) return []
  const sender = await actorRow(actor.userId)
  if (!sender) throw new Error('No such user')
  const dayAgo = new Date(Date.now() - DAY_MS)
  const mine = eq(videoInviteEmail.sentByUserId, actor.userId)
  const [, sent] = await db.batch([
    db.delete(videoInviteEmail).where(and(mine, lte(videoInviteEmail.createdAt, dayAgo))),
    db.select({ email: videoInviteEmail.email }).from(videoInviteEmail).where(and(mine, gt(videoInviteEmail.createdAt, dayAgo))),
  ])

  const notEmailed: NotEmailed[] = []
  for (const email of to) {
    if (sent.length >= MAX_A_DAY || sent.filter((one) => one.email === email).length >= MAX_TO_ONE_A_DAY) {
      notEmailed.push({ email, error: 'rate_limited' })
      continue
    }
    sent.push({ email })
    await db.insert(videoInviteEmail).values({ id: crypto.randomUUID(), sentByUserId: actor.userId, email })
    try {
      await sendVideoInviteEmail(email, { title, sender: { name: personName(sender), email: sender.email }, message: message || null, url, onlyInvited })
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
