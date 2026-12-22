// Copies a scraped file into the MEDIA bucket and records it as a post_asset. Signed CDN URLs expire within hours,
// so the Workflow downloads right after the scrape and scrapes again when a URL has gone stale.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { MAX_VIDEO_BYTES, type AssetRole } from '#/lib/carousel'
import { db } from '#/server/db/client'
import { postAsset } from '#/server/db/schema'
import { ExpectedError } from '#/server/expected-error'
import { fetchRemote } from '#/server/remote-file'
import { ProcessFailure } from './failure'
import type { ScrapedItem, ScrapedPost, ScrapeSource } from './scrape'

const EXTENSIONS: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
}
const DEFAULT_TYPE: Record<AssetRole, string> = { video: 'video/mp4', image: 'image/jpeg', cover: 'image/jpeg', audio: 'audio/mp4' }
/** Covers, photos and audio tracks are small; anything bigger is not what the URL claimed. */
const MAX_OTHER_BYTES = 30 * 1024 ** 2
const HEADERS_TIMEOUT_MS = 90_000

// Under the post, the hub every user shares, so purging a post's files is one prefix delete.
export const sourceKey = (postId: string, item: Pick<ScrapedItem, 'role' | 'ordinal'>, contentType: string) =>
  `posts/${postId}/source/${item.ordinal}-${item.role}.${EXTENSIONS[contentType] ?? 'bin'}`

type Downloaded = { assetId: string } | { expired: true }

/**
 * Downloads one item unless the post already has it. A 403, 404 or 410 means the signed URL went stale: the
 * caller scrapes again. Other HTTP failures throw, so the step retries.
 */
export async function downloadItem(
  target: { postId: string; source: ScrapeSource },
  scraped: Pick<ScrapedPost, 'durationMs' | 'width' | 'height'>,
  item: ScrapedItem,
): Promise<Downloaded> {
  const existing = await findAsset(target.postId, item.role, item.ordinal)
  if (existing) return { assetId: existing.id }

  const fetched = await fetchRemote(item.url, { accept: '*/*', timeoutMs: HEADERS_TIMEOUT_MS, platform: true })
  if (!fetched.ok) {
    if (fetched.status && [403, 404, 410].includes(fetched.status)) return { expired: true }
    throw new ExpectedError(`download failed with ${fetched.status ?? fetched.error}`)
  }
  const { response } = fetched
  if (!response.body) throw new ExpectedError(`download failed with ${response.status} and no body`)
  const max = item.role === 'video' ? MAX_VIDEO_BYTES : MAX_OTHER_BYTES
  const length = Number(response.headers.get('content-length') ?? NaN)
  if (length > max) {
    await response.body.cancel()
    throw new ProcessFailure(item.role === 'video' ? 'too_large' : 'download_failed', `${item.role} is ${length} bytes`)
  }
  // Served later from our own origin, so only a media type we know is kept: never HTML or SVG, which can run script.
  const claimed = [response.headers.get('content-type')?.split(';')[0]?.trim(), item.contentType]
  const contentType = claimed.find((type) => type && Object.hasOwn(EXTENSIONS, type)) ?? DEFAULT_TYPE[item.role]
  const key = sourceKey(target.postId, item, contentType)
  // R2 streams a body of known length; without one, buffer it and check the size first.
  const body = Number.isFinite(length) ? response.body : await response.arrayBuffer()
  if (body instanceof ArrayBuffer && body.byteLength > max) {
    throw new ProcessFailure(item.role === 'video' ? 'too_large' : 'download_failed', `${item.role} is ${body.byteLength} bytes`)
  }
  const stored = await env.MEDIA.put(key, body, { httpMetadata: { contentType } })

  const isVideo = item.role === 'video'
  await db
    .insert(postAsset)
    .values({
      id: crypto.randomUUID(),
      postId: target.postId,
      role: item.role,
      ordinal: item.ordinal,
      r2Key: key,
      contentType,
      sizeBytes: stored.size,
      width: isVideo ? scraped.width : null,
      height: isVideo ? scraped.height : null,
      durationMs: isVideo ? scraped.durationMs : null,
      source: target.source,
    })
    .onConflictDoNothing()
  const saved = await findAsset(target.postId, item.role, item.ordinal)
  if (!saved) throw new Error('asset row missing after insert')
  return { assetId: saved.id }
}

export function findAsset(postId: string, role: AssetRole, ordinal: number) {
  return db
    .select({ id: postAsset.id, r2Key: postAsset.r2Key, durationMs: postAsset.durationMs })
    .from(postAsset)
    .where(and(eq(postAsset.postId, postId), eq(postAsset.role, role), eq(postAsset.ordinal, ordinal)))
    .get()
}
