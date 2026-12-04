// The showcase: the latest videos of one connected account, named by SHOWCASE_ACCOUNT ("platform:handle"), that the
// public landing page shows in its picker demo. A public read with no actor: it reaches only that account's videos,
// only while some brand still has it connected, and only what the account's sync already stored (caption, length,
// date, and the cover in R2). Posts arrive through the account's ordinary sync, so the page keeps up on its own.
import { env } from 'cloudflare:workers'
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '#/server/db/client'
import { PLATFORMS, post, socialAccount, socialConnection } from '#/server/db/schema'
import { viewGranted } from '#/server/social/features'

// A connection that is still the creator's: a lapsed token keeps its posts up, a disconnect or revoke takes them down.
const CONNECTED = ['active', 'needs_reauth'] as const

export const listShowcasePostsInput = z.object({ limit: z.number().int().min(1).max(24).default(8) })

export type ShowcasePost = { id: string; platform: (typeof PLATFORMS)[number]; handle: string; caption: string | null; durationMs: number | null; postedAt: Date }

/** The account SHOWCASE_ACCOUNT names, or null when it is empty or malformed. */
export function showcaseAccount() {
  const [platform, handle, ...rest] = String(env.SHOWCASE_ACCOUNT ?? '').split(':')
  const parsed = z.enum(PLATFORMS).safeParse(platform)
  return parsed.success && handle && rest.length === 0 ? { platform: parsed.data, handle } : null
}

/** Conditions every showcase post meets: a video of the showcase account, still connected, with a stored cover. */
export function showcaseOnly(account: { platform: (typeof PLATFORMS)[number]; handle: string }) {
  const connected = db
    .select({ id: socialConnection.socialAccountId })
    .from(socialConnection)
    // Only through a connection granted "View posts", like everything else that shows an account's posts.
    .where(and(inArray(socialConnection.status, CONNECTED), viewGranted()))
  return and(
    eq(socialAccount.platform, account.platform),
    eq(socialAccount.handle, account.handle),
    inArray(socialAccount.id, connected),
    eq(post.mediaType, 'video'),
    isNotNull(post.coverKey),
    isNotNull(post.postedAt),
  )
}

/** The showcase account's latest videos with covers, newest first. `not_configured` when SHOWCASE_ACCOUNT names none. */
export async function listShowcasePosts(
  input: z.input<typeof listShowcasePostsInput> = {},
): Promise<{ ok: true; posts: ShowcasePost[] } | { ok: false; error: 'not_configured' }> {
  const { limit } = listShowcasePostsInput.parse(input)
  const account = showcaseAccount()
  if (!account) return { ok: false, error: 'not_configured' }
  const rows = await db
    .select({ id: post.id, platform: post.platform, handle: socialAccount.handle, caption: post.caption, title: post.title, durationMs: post.durationMs, postedAt: post.postedAt })
    .from(post)
    .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
    .where(showcaseOnly(account))
    .orderBy(desc(post.postedAt), desc(post.id))
    .limit(limit)
    .all()
  return { ok: true, posts: rows.map(({ title, caption, handle, postedAt, ...row }) => ({ ...row, handle: handle ?? account.handle, caption: caption ?? title, postedAt: postedAt! })) }
}

/** A showcase post's stored cover. Any other post, even a real one, is `not_found`. */
export async function showcaseCover(postId: string) {
  const account = showcaseAccount()
  const row = account
    ? await db
        .select({ key: post.coverKey })
        .from(post)
        .innerJoin(socialAccount, eq(socialAccount.id, post.socialAccountId))
        .where(and(eq(post.id, postId), showcaseOnly(account)))
        .get()
    : undefined
  const object = row?.key ? await env.MEDIA.get(row.key) : null
  return object ? { ok: true as const, object } : { ok: false as const, error: 'not_found' as const }
}
