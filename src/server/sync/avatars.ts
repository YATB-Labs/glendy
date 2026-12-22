// Copies account profile pictures from short-lived platform CDN URLs into the MEDIA bucket,
// overwritten on connect and every sync so profile picture changes stay up to date.
import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { socialAccount } from '#/server/db/schema'
import { fetchRemote } from '#/server/remote-file'
import type { SocialAccountId } from '#/server/social/types'
import { isPhotoType } from './covers'

const MAX_BYTES = 5 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 10_000

// Grouped by account alongside post covers, so deleting an account's data is one prefix delete.
export const avatarKey = (accountId: SocialAccountId) => `accounts/${accountId}/avatar`

/** Same-origin URL for an account's stored avatar, with a cache-busting timestamp when available. */
export const accountAvatarUrl = (accountId: string, key: string | null, updatedAt?: Date | null) =>
  key ? `/api/accounts/${accountId}/avatar${updatedAt ? `?v=${updatedAt.getTime()}` : ''}` : null

/**
 * Downloads the account's current profile picture into the MEDIA bucket and records its key and timestamp.
 * Overwrites any previous copy on re-sync so avatar changes propagate. A failed download is skipped and keeps
 * any previously stored copy intact; it never fails a connect or sync. When `url` is null (the account has no
 * avatar on the platform), any previously stored copy is cleared.
 */
export async function storeAvatar(accountId: SocialAccountId, url: string | null, now = new Date()): Promise<boolean> {
  if (!url) {
    const row = await db
      .select({ key: socialAccount.avatarKey })
      .from(socialAccount)
      .where(eq(socialAccount.id, accountId))
      .get()
    if (!row?.key) return false
    await db
      .update(socialAccount)
      .set({ avatarKey: null, avatarUpdatedAt: null })
      .where(eq(socialAccount.id, accountId))
    await env.MEDIA.delete(row.key).catch(() => {})
    return false
  }
  const key = avatarKey(accountId)
  try {
    const fetched = await fetchRemote(url, { accept: 'image/*', timeoutMs: DOWNLOAD_TIMEOUT_MS, platform: true })
    if (!fetched.ok) {
      console.warn('Skipped an avatar', { accountId, status: fetched.status ?? fetched.error })
      return false
    }
    const { response } = fetched
    const type = response.headers.get('content-type') ?? ''
    const length = Number(response.headers.get('content-length') ?? 0)
    // Only a photo of a sane size is an avatar.
    if (!isPhotoType(type) || length > MAX_BYTES) {
      await response.body?.cancel()
      console.warn('Skipped an avatar', { accountId, status: response.status, type })
      return false
    }
    const body = await response.arrayBuffer()
    if (body.byteLength === 0 || body.byteLength > MAX_BYTES) return false
    await env.MEDIA.put(key, body, { httpMetadata: { contentType: type } })
    await db
      .update(socialAccount)
      .set({ avatarKey: key, avatarUpdatedAt: now })
      .where(eq(socialAccount.id, accountId))
    return true
  } catch (error) {
    console.warn('Could not store an avatar', { accountId, error: String(error) })
    return false
  }
}
