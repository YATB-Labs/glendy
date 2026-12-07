// The comment auto-replies flag (docs/design/auto-replies.md, "Flag"). Evaluates Cloudflare Flagship (`env.FLAGS`,
// flag key `comment-auto-reply`) per user email, with `COMMENT_AUTO_REPLY_ENABLED="true"` as a global override for
// local dev and tests. Every boundary checks it again on the server: the replies page and its operations, the connect
// start and callback, the webhook, and each send.
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { user } from '#/server/db/schema'

const FLAG_KEY = 'comment-auto-reply'

const flagsBinding = () => (env as { FLAGS?: Flagship }).FLAGS

// System-level gate (webhooks, workflow sends, cron recovery): on when globally enabled or when Flagship is bound
// (only users who evaluate true in Flagship can connect with replies or create rules).
export const commentAutoReplyEnabled = () =>
  (env.COMMENT_AUTO_REPLY_ENABLED as string) === 'true' || Boolean(flagsBinding())

export async function commentAutoReplyEnabledForEmail(email: string | null | undefined, userId?: string): Promise<boolean> {
  if ((env.COMMENT_AUTO_REPLY_ENABLED as string) === 'true') return true
  const flags = flagsBinding()
  if (!flags || !email) return false
  const normalized = email.trim().toLowerCase()
  return flags.getBooleanValue(FLAG_KEY, false, userId ? { targetingKey: userId, email: normalized } : { email: normalized })
}

export async function commentAutoReplyEnabledForUser(userId: string): Promise<boolean> {
  if ((env.COMMENT_AUTO_REPLY_ENABLED as string) === 'true') return true
  const flags = flagsBinding()
  if (!flags) return false
  const row = await db.select({ email: user.email }).from(user).where(eq(user.id, userId)).get()
  if (!row) return false
  return commentAutoReplyEnabledForEmail(row.email, userId)
}
