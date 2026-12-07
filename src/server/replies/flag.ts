// The comment auto-replies flag (docs/design/auto-replies.md, "Flag"). A wrangler var, "false" in production
// until Meta approves the comment and message permissions, with an optional per-email allowlist for Meta App Review.
// Every boundary checks it again on the server: the replies page and its operations, the connect start and callback,
// the webhook, and each send.
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { user } from '#/server/db/schema'

const allowlist = () =>
  ((env as { COMMENT_AUTO_REPLY_ALLOWLIST?: string }).COMMENT_AUTO_REPLY_ALLOWLIST ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)

// wrangler types the value as the literal in wrangler.jsonc; .dev.vars overrides it.
export const commentAutoReplyEnabled = () =>
  (env.COMMENT_AUTO_REPLY_ENABLED as string) === 'true' || allowlist().length > 0

export const commentAutoReplyEnabledForEmail = (email: string | null | undefined) => {
  if ((env.COMMENT_AUTO_REPLY_ENABLED as string) === 'true') return true
  const list = allowlist()
  return list.length > 0 && Boolean(email && list.includes(email.trim().toLowerCase()))
}

export async function commentAutoReplyEnabledForUser(userId: string): Promise<boolean> {
  if ((env.COMMENT_AUTO_REPLY_ENABLED as string) === 'true') return true
  const list = allowlist()
  if (list.length === 0) return false
  const row = await db.select({ email: user.email }).from(user).where(eq(user.id, userId)).get()
  return Boolean(row && list.includes(row.email.trim().toLowerCase()))
}
