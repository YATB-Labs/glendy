// Fetching a file from a URL an agent or a platform's API gives: public HTTPS hosts only, checked again at every redirect.
// This deployment's own public R2 files are read from the bucket, never by fetching the Worker from itself.
import { env } from 'cloudflare:workers'

const MAX_REDIRECTS = 3
const BLOCKED_HOST_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.localdomain'] as const

function ownHost(): string | null {
  const base = env.BETTER_AUTH_URL
  if (!base) return null
  try {
    return new URL(base).hostname.toLowerCase()
  } catch {
    return null
  }
}

function parsedPublicHttpsUrl(rawUrl: string): URL | null {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  if (url.port && url.port !== '443') return null

  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host) return null
  // Reject IPv6 literals ([::1], [::ffff:127.0.0.1], [fe80::1], etc.)
  if (host.startsWith('[') || host.includes(':')) return null
  // Reject IPv4 literals (URL parser already normalizes decimal/hex/octal IPv4 forms to dotted quad)
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null
  // Reject single-label hosts and local/internal namespaces
  if (!host.includes('.')) return null
  if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) return null
  return url
}

function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.$/, '')
}

function isOwnHost(host: string): boolean {
  const self = ownHost()
  return Boolean(self && (host === self || host.endsWith(`.${self}`)))
}

/** The R2 object a public route of this deployment serves, or null when the path is not one of those routes. */
function ownPublicObject(url: URL): { bucket: R2Bucket; key: string; contentType?: string } | null {
  const path = url.pathname
  if (!path.startsWith('/') || path.includes('\\') || path.includes('\0')) return null
  if (path.split('/').some((part) => part === '.' || part === '..')) return null
  if (path.startsWith('/starter-styles/')) {
    const key = path.slice(1)
    return key === 'starter-styles/' ? null : { bucket: env.MEDIA, key, contentType: 'image/jpeg' }
  }
  if (path.startsWith('/site/')) {
    const key = path.slice(1)
    return key === 'site/' ? null : { bucket: env.MEDIA, key }
  }
  if (path.startsWith('/blog-media/')) {
    const key = path.slice('/blog-media/'.length)
    return key ? { bucket: env.BLOG_MEDIA, key } : null
  }
  return null
}

/**
 * Validates that a remote URL is a public HTTPS URL safe to fetch from a Cloudflare Worker.
 * Note: Workers has no raw DNS resolution API, so hostnames resolving to private IPs rely on Cloudflare edge egress
 * in production; in local dev and production we block all IP literals, loopback/internal suffixes, and this deployment's own host.
 */
export function validateRemoteUrl(rawUrl: string): URL | null {
  const url = parsedPublicHttpsUrl(rawUrl)
  if (!url) return null
  // Reject this deployment's own host with its subdomains
  if (isOwnHost(hostOf(url))) return null
  return url
}

/** True when the URL is on this deployment, including a subdomain of `BETTER_AUTH_URL`. */
export function isOwnDeploymentUrl(rawUrl: string): boolean {
  const url = parsedPublicHttpsUrl(rawUrl)
  return Boolean(url && isOwnHost(hostOf(url)))
}

/** A public file this deployment already serves, which `fetchRemote` reads without an outbound request. */
function ownPublicAssetUrl(rawUrl: string): URL | null {
  const url = parsedPublicHttpsUrl(rawUrl)
  const self = ownHost()
  if (!url || !self || hostOf(url) !== self) return null
  return ownPublicObject(url) ? url : null
}

/** Whether `fetchRemote` will accept the URL: a public HTTPS host, or one of this deployment's public files. */
export function canFetchRemoteUrl(rawUrl: string): boolean {
  return Boolean(validateRemoteUrl(rawUrl) || ownPublicAssetUrl(rawUrl))
}

export type RemoteFile =
  | { ok: true; response: Response; finalUrl: URL }
  /** `status` is the host's answer, when it gave one. */
  | { ok: false; error: 'blocked_url' | 'fetch_failed'; status?: number }

/** A media URL from a platform's API. The API's own origin counts too, which is a fake server on localhost in local development. */
function validatePlatformUrl(rawUrl: string): URL | null {
  const url = URL.parse(rawUrl)
  const own = [env.TIKTOK_API_ORIGIN, env.META_GRAPH_ORIGIN, env.APIFY_API_ORIGIN, env.YOUTUBE_API_BASE_URL].some((origin) => origin && url?.origin === URL.parse(origin)?.origin)
  return own ? url : validateRemoteUrl(rawUrl)
}

async function readOwnPublicAsset(url: URL): Promise<Response | null> {
  const object = ownPublicObject(url)
  if (!object) return null
  const stored = await object.bucket.get(object.key)
  if (!stored) return null
  return new Response(stored.body, { headers: { 'content-type': object.contentType ?? stored.httpMetadata?.contentType ?? 'application/octet-stream' } })
}

function hopTarget(rawUrl: string, platform: boolean): { own: URL } | { remote: URL } | { error: 'blocked_url' } {
  if (!platform) {
    const own = ownPublicAssetUrl(rawUrl)
    if (own) return { own }
  }
  const remote = (platform ? validatePlatformUrl : validateRemoteUrl)(rawUrl)
  return remote ? { remote } : { error: 'blocked_url' }
}

/** GETs a public URL. The caller reads or cancels the body. `timeoutMs` is for each hop, and the last one's covers reading the body. */
export async function fetchRemote(rawUrl: string, { accept, timeoutMs, fetchImpl = fetch, platform = false }: { accept: string; timeoutMs: number; fetchImpl?: typeof fetch; platform?: boolean }): Promise<RemoteFile> {
  let currentRaw = rawUrl

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const next = hopTarget(currentRaw, platform)
    if ('error' in next) return { ok: false, error: next.error }
    if ('own' in next) {
      const response = await readOwnPublicAsset(next.own)
      if (!response) return { ok: false, error: 'fetch_failed', status: 404 }
      return { ok: true, response, finalUrl: next.own }
    }

    let response: Response
    try {
      response = await fetchImpl(next.remote.toString(), { method: 'GET', redirect: 'manual', credentials: 'omit', headers: { accept }, signal: AbortSignal.timeout(timeoutMs) })
    } catch {
      return { ok: false, error: 'fetch_failed' }
    }
    if (response.ok) return { ok: true, response, finalUrl: next.remote }

    await response.body?.cancel().catch(() => {})
    const location = response.status >= 300 && response.status < 400 && response.headers.get('location')
    if (!location) return { ok: false, error: 'fetch_failed', status: response.status }
    currentRaw = URL.parse(location, next.remote)?.toString() ?? ''
  }

  return { ok: false, error: 'fetch_failed' }
}

/** The file name a URL ends in, or null when it has none. */
export function fileNameFromUrl(url: URL): string | null {
  const segment = url.pathname.split('/').filter(Boolean).pop()
  if (!segment) return null
  let name = segment
  try {
    name = decodeURIComponent(segment).trim()
  } catch {
    // Not valid percent-encoding: the segment as it is.
  }
  return name && name.length <= 255 ? name : null
}
