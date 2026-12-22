// Copies post covers from the platform's short-lived URLs into the MEDIA bucket, once per post.
import { env } from 'cloudflare:workers'
import { and, eq, gt, inArray, isNull } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { post } from '#/server/db/schema'
import { fetchRemote } from '#/server/remote-file'
import type { SocialAccountId } from '#/server/social/types'

const MAX_BYTES = 10 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 30_000
/** Whether a content type is a photo's. Not SVG: files are served from our own origin, where an SVG can run script. */
export const isPhotoType = (type: string) => /^image\/(jpeg|png|webp|gif|avif|heic|heif)\s*(;|$)/i.test(type)

// Grouped by account, so deleting an account's data is one prefix delete.
export const coverKey = (accountId: SocialAccountId, postId: string) => `accounts/${accountId}/posts/${postId}/cover`

/**
 * Downloads the cover of each listed post that has no stored copy yet and a URL that hasn't expired.
 * A cover that fails to download is skipped and left null, so the next sync tries it again;
 * it never fails the sync. Returns how many covers were stored.
 */
export async function storeCovers(accountId: SocialAccountId, platformPostIds: string[], now = new Date()) {
  if (platformPostIds.length === 0) return 0
  const missing = await db
    .select({ id: post.id, url: post.coverUrl })
    .from(post)
    .where(
      and(
        eq(post.socialAccountId, accountId),
        inArray(post.platformPostId, platformPostIds),
        isNull(post.coverKey),
        gt(post.coverUrlExpiresAt, now),
      ),
    )
  const stored = (await Promise.all(missing.map(({ id, url }) => download(accountId, id, url)))).filter((s) => s !== null)
  const [first, ...rest] = stored.map(({ id, key }) => db.update(post).set({ coverKey: key }).where(eq(post.id, id)))
  if (first) await db.batch([first, ...rest])
  return stored.length
}

async function download(accountId: SocialAccountId, postId: string, url: string | null) {
  if (!url) return null
  const key = coverKey(accountId, postId)
  try {
    const fetched = await fetchRemote(url, { accept: 'image/*', timeoutMs: DOWNLOAD_TIMEOUT_MS, platform: true })
    if (!fetched.ok) {
      console.warn('Skipped a cover', { postId, status: fetched.status ?? fetched.error })
      return null
    }
    const { response } = fetched
    const type = response.headers.get('content-type') ?? ''
    const length = Number(response.headers.get('content-length') ?? 0)
    // Only a photo of a sane size is a cover.
    if (!isPhotoType(type) || length > MAX_BYTES) {
      await response.body?.cancel()
      console.warn('Skipped a cover', { postId, status: response.status, type })
      return null
    }
    const body = await response.arrayBuffer()
    if (body.byteLength > MAX_BYTES) return null
    await env.MEDIA.put(key, body, { httpMetadata: { contentType: type } })
    return { id: postId, key }
  } catch (error) {
    console.warn('Could not store a cover', { postId, error: String(error) })
    return null
  }
}
