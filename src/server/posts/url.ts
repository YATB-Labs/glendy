// Reads a TikTok or Instagram post link into the post's hub key, so the same post pasted twice is one row.

export type PostRef = { platform: 'tiktok' | 'instagram'; platformPostId: string; permalink: string; authorHandle: string | null }

/** TikTok's share links redirect once to the full URL. */
const SHORT_HOSTS = new Set(['vm.tiktok.com', 'vt.tiktok.com'])

function toUrl(raw: string) {
  try {
    return new URL(raw.trim())
  } catch {
    return null
  }
}

/** A post's platform, id and canonical link, or null for a link that isn't one post. */
export function parsePostUrl(raw: string): PostRef | null {
  const url = toUrl(raw)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return null
  const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '')
  if (host === 'tiktok.com') {
    const m = url.pathname.match(/^\/@([\w.-]+)\/(video|photo)\/(\d+)/)
    return m ? { platform: 'tiktok', platformPostId: m[3], permalink: `https://www.tiktok.com/@${m[1]}/${m[2]}/${m[3]}`, authorHandle: m[1] } : null
  }
  if (host === 'instagram.com') {
    // /p/{code}, /reel/{code}, /reels/{code}, also behind a username: /{user}/p/{code}.
    const m = url.pathname.match(/^\/(?:[\w.]+\/)?(p|reels?)\/([\w-]+)/)
    // Synced posts are keyed by Instagram's numeric media id, and a real shortcode is never all digits: taken as a code,
    // such a link would open another creator's synced post.
    if (!m || /^\d+$/.test(m[2])) return null
    return { platform: 'instagram', platformPostId: m[2], permalink: `https://www.instagram.com/${m[1] === 'p' ? 'p' : 'reel'}/${m[2]}/`, authorHandle: null }
  }
  return null
}

/** parsePostUrl, following a TikTok share link's one redirect first. */
export async function resolvePostUrl(raw: string): Promise<PostRef | null> {
  const direct = parsePostUrl(raw)
  const url = toUrl(raw)
  if (direct || !url || url.protocol !== 'https:' || !SHORT_HOSTS.has(url.hostname)) return direct
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) }).catch(() => null)
  await response?.body?.cancel()
  const location = response?.headers.get('location')
  return location ? parsePostUrl(new URL(location, url).toString()) : null
}
