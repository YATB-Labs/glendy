// Fetching a file from a URL an agent or a platform's API gives: public HTTPS hosts only, checked again at every redirect.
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

/**
 * Validates that a remote URL is a public HTTPS URL safe to fetch from a Cloudflare Worker.
 * Note: Workers has no raw DNS resolution API, so hostnames resolving to private IPs rely on Cloudflare edge egress
 * in production; in local dev and production we block all IP literals, loopback/internal suffixes, and this deployment's own host.
 */
export function validateRemoteUrl(rawUrl: string): URL | null {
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
  // Reject single-label hosts, local/internal namespaces, and this deployment's own host with its subdomains
  if (!host.includes('.')) return null
  if (host === 'localhost' || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) return null
  const self = ownHost()
  if (self && (host === self || host.endsWith(`.${self}`))) return null

  return url
}

export type RemoteFile =
  | { ok: true; response: Response; finalUrl: URL }
  /** `status` is the host's answer, when it gave one. */
  | { ok: false; error: 'blocked_url' | 'fetch_failed'; status?: number }

/** A media URL from a platform's API. The API's own origin counts too, which is a fake server on localhost in local development. */
function validatePlatformUrl(rawUrl: string): URL | null {
  const url = URL.parse(rawUrl)
  const own = [env.TIKTOK_API_ORIGIN, env.META_GRAPH_ORIGIN, env.APIFY_API_ORIGIN].some((origin) => origin && url?.origin === URL.parse(origin)?.origin)
  return own ? url : validateRemoteUrl(rawUrl)
}

/** GETs a public URL. The caller reads or cancels the body. `timeoutMs` is for each hop, and the last one's covers reading the body. */
export async function fetchRemote(rawUrl: string, { accept, timeoutMs, fetchImpl = fetch, platform = false }: { accept: string; timeoutMs: number; fetchImpl?: typeof fetch; platform?: boolean }): Promise<RemoteFile> {
  const validate = platform ? validatePlatformUrl : validateRemoteUrl
  let current = validate(rawUrl)
  if (!current) return { ok: false, error: 'blocked_url' }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response: Response
    try {
      response = await fetchImpl(current.toString(), { method: 'GET', redirect: 'manual', credentials: 'omit', headers: { accept }, signal: AbortSignal.timeout(timeoutMs) })
    } catch {
      return { ok: false, error: 'fetch_failed' }
    }
    if (response.ok) return { ok: true, response, finalUrl: current }

    await response.body?.cancel().catch(() => {})
    const location = response.status >= 300 && response.status < 400 && response.headers.get('location')
    if (!location) return { ok: false, error: 'fetch_failed', status: response.status }
    current = validate(URL.parse(location, current)?.toString() ?? '')
    if (!current) return { ok: false, error: 'blocked_url' }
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
