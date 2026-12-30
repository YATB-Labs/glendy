// Pure OAuth 2.1 redirect URI and login return-to helpers. Shared by server validation and unit tests.

const BLOCKED_SCHEMES = new Set([
  'javascript:',
  'data:',
  'file:',
  'vbscript:',
  'blob:',
  'about:',
  'ws:',
  'wss:',
  'ftp:',
])

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Whether `raw` is a valid OAuth 2.1 client redirect URI:
 * - https:// (web connectors like Claude.ai, ChatGPT, VS Code Web)
 * - http://localhost, http://127.0.0.1, or http://[::1] (CLI/desktop loopback callbacks per RFC 8252 §7.3)
 * - private-use custom URI schemes (e.g. cursor://...) per RFC 8252 §7.1, excluding dangerous schemes
 * Rejects fragments, embedded credentials, and non-loopback http.
 */
export function isAllowedRedirectUri(raw: string): boolean {
  if (!raw || raw.length > 2000) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.hash || url.username || url.password) return false
  if (url.protocol === 'https:') return Boolean(url.hostname)
  if (url.protocol === 'http:') return LOOPBACK_HOSTS.has(url.hostname)
  if (BLOCKED_SCHEMES.has(url.protocol)) return false
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol)
}

/**
 * Exact redirect URI match per OAuth 2.1 §8.4.2, allowing ephemeral port variation ONLY for loopback
 * HTTP URIs (RFC 8252 §7.3).
 */
export function redirectMatches(registered: string, presented: string): boolean {
  if (registered === presented) return true
  try {
    const a = new URL(registered)
    const b = new URL(presented)
    if (a.protocol !== 'http:' || b.protocol !== 'http:') return false
    if (!LOOPBACK_HOSTS.has(a.hostname) || a.hostname !== b.hostname) return false
    return a.pathname === b.pathname && a.search === b.search && !b.hash && !b.username && !b.password
  } catch {
    return false
  }
}

/** Human-readable destination label shown on the OAuth consent screen and Connected agents list. */
export function redirectHostLabel(raw: string): string {
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.host
    return `${url.protocol}//${url.host}`
  } catch {
    return raw
  }
}

/**
 * Allowlists post-login return paths so `/login?next=...` can only redirect back to `/oauth/authorize?...`
 * `/billing/upgrade` (with an optional query), `/invite?...`, `/watch?...`, `/videos/<id>` or `/notifications?...` on the same origin. Blocks protocol-relative (`//evil.com`),
 * backslashes, hashes, and absolute URLs.
 */
export function safeNextPath(next: unknown): string | null {
  if (typeof next !== 'string') return null
  if (next.includes('\\') || next.startsWith('//') || next.includes('#')) return null
  const isOAuth = next.startsWith('/oauth/authorize?')
  const isUpgrade = next === '/billing/upgrade' || next.startsWith('/billing/upgrade?')
  const isInvite = next.startsWith('/invite?')
  const isWatch = next.startsWith('/watch?')
  const isVideo = next.startsWith('/videos/')
  const isNotifications = next.startsWith('/notifications?')
  if (!isOAuth && !isUpgrade && !isInvite && !isWatch && !isVideo && !isNotifications) return null
  try {
    const parsed = new URL(next, 'https://glendy.invalid')
    if (parsed.origin !== 'https://glendy.invalid' || parsed.hash) return null
    if (isOAuth && parsed.pathname !== '/oauth/authorize') return null
    if (isUpgrade && parsed.pathname !== '/billing/upgrade') return null
    if (isInvite && parsed.pathname !== '/invite') return null
    if (isWatch && parsed.pathname !== '/watch') return null
    if (isNotifications && parsed.pathname !== '/notifications') return null
    if (isVideo && !/^\/videos\/[\w-]+$/.test(parsed.pathname)) return null
    return `${parsed.pathname}${parsed.search}`
  } catch {
    return null
  }
}

/** Whether a `safeNextPath` target is a server-only redirect route that needs a full document navigation. */
export function isServerRedirectPath(path: string): boolean {
  return path === '/billing/upgrade' || path.startsWith('/billing/upgrade?')
}
