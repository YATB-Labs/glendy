// A stand-in for TikTok's OAuth, user-info and video-list endpoints, for local development and verify:flow.
// TikTok only redirects to registered https URLs, so the real one can't be used from localhost.
// Point TIKTOK_AUTH_ORIGIN and TIKTOK_API_ORIGIN in .dev.vars at it. Usage: npm run fake:tiktok
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { fileURLToPath } from 'node:url'

export const FAKE_TIKTOK_PORT = 3101

const profile = (id: string, username: string, display_name: string, follower_count: number, video_count: number) => ({
  open_id: `open-${id}`,
  union_id: `union-${id}`,
  username,
  display_name,
  bio_description: `${display_name} makes videos`,
  profile_deep_link: `https://vm.tiktok.com/fake-${username}/`,
  is_verified: false,
  follower_count,
  following_count: 120,
  likes_count: follower_count * 10,
  video_count,
})

export const FAKE_TIKTOK_ACCOUNTS = {
  dana: profile('dana', 'dana.kim', 'Dana Kim', 48_200, 45),
  cooks: profile('cooks', 'dana.cooks', 'Dana Cooks', 3_100, 3),
} as const
type AccountKey = keyof typeof FAKE_TIKTOK_ACCOUNTS

const NEWEST = Date.UTC(2026, 10, 1) / 1000

/** A 1×1 PNG, served for every cover URL. */
export const FAKE_COVER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==',
  'base64',
)

/** The account's public videos, newest first, one a day back from November 1, 2026. */
export function fakeVideos(account: AccountKey) {
  const { username, video_count } = FAKE_TIKTOK_ACCOUNTS[account]
  return Array.from({ length: video_count }, (_, i) => ({
    id: `${username}-video-${i}`,
    create_time: NEWEST - i * 86_400,
    share_url: `https://www.tiktok.com/@${username}/video/${username}-video-${i}`,
    title: '',
    video_description: `Video ${i} #fake`,
    duration: 15 + i,
    width: 1080,
    height: 1920,
    embed_link: `https://www.tiktok.com/player/v1/${username}-video-${i}`,
    is_aigc: false,
    cover_image_url: `http://localhost:${FAKE_TIKTOK_PORT}/__fake/cover/${i}.png`,
    view_count: 1000 * (i + 1),
    like_count: 100 * (i + 1),
    comment_count: 10 * (i + 1),
    share_count: i + 1,
  }))
}

export function startFakeTiktok(port = FAKE_TIKTOK_PORT): Promise<Server> {
  const codes = new Map<string, { account: AccountKey; scopes: string[] }>()
  const accessTokens = new Map<string, AccountKey>()
  const refreshTokens = new Map<string, { account: AccountKey; scopes: string[] }>()
  const revoked: AccountKey[] = []
  let issued = 0

  const json = (status: number, body: unknown) => ({ status, type: 'application/json', body: JSON.stringify(body) })
  const redirectTo = (location: string) => ({ status: 302, location })

  function issue(account: AccountKey, scopes: string[]) {
    issued++
    const access = `act.${account}.${issued}`
    const refresh = `rft.${account}.${issued}`
    accessTokens.set(access, account)
    refreshTokens.set(refresh, { account, scopes })
    return json(200, {
      access_token: access,
      expires_in: 86_400,
      open_id: FAKE_TIKTOK_ACCOUNTS[account].open_id,
      refresh_token: refresh,
      refresh_expires_in: 31_536_000,
      scope: scopes.join(','),
      token_type: 'Bearer',
    })
  }

  async function handle(req: IncomingMessage) {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`)
    const q = url.searchParams

    if (req.method === 'GET' && url.pathname === '/v2/auth/authorize/') {
      const hidden = ['redirect_uri', 'state']
        .map((k) => `<input type="hidden" name="${k}" value="${escape(q.get(k) ?? '')}">`)
        .join('')
      const scopes = (q.get('scope') ?? '')
        .split(',')
        .map((s) => `<label><input type="checkbox" name="scope" value="${escape(s)}" checked> ${escape(s)}</label><br>`)
        .join('')
      const accounts = Object.entries(FAKE_TIKTOK_ACCOUNTS)
        .map(([key, a]) => `<button name="account" value="${key}">Authorize as @${a.username}</button>`)
        .join(' ')
      return {
        status: 200,
        type: 'text/html',
        body: `<!doctype html><title>Fake TikTok</title><h1>Fake TikTok</h1><p>client_key: ${escape(q.get('client_key') ?? '')}</p>
<form action="/__fake/decide">${hidden}${scopes}${accounts} <button name="cancel" value="1">Cancel</button></form>`,
      }
    }

    if (req.method === 'GET' && url.pathname === '/__fake/decide') {
      const back = new URL(q.get('redirect_uri') ?? '')
      back.searchParams.set('state', q.get('state') ?? '')
      if (q.get('cancel')) {
        back.searchParams.set('error', 'access_denied')
        back.searchParams.set('error_description', 'The user denied the request')
        return redirectTo(back.toString())
      }
      const code = `code-${crypto.randomUUID()}`
      const scopes = q.getAll('scope')
      codes.set(code, { account: q.get('account') as AccountKey, scopes })
      back.searchParams.set('code', code)
      back.searchParams.set('scopes', scopes.join(','))
      return redirectTo(back.toString())
    }

    if (req.method === 'POST' && url.pathname === '/v2/oauth/token/') {
      const form = new URLSearchParams(await body(req))
      if (!form.get('client_key') || !form.get('client_secret')) return json(401, { error: 'invalid_client', log_id: 'fake' })
      if (form.get('grant_type') === 'authorization_code') {
        const grant = codes.get(form.get('code') ?? '')
        if (!grant) return json(400, { error: 'invalid_grant', error_description: 'Code is invalid', log_id: 'fake' })
        codes.delete(form.get('code') ?? '')
        return issue(grant.account, grant.scopes)
      }
      if (form.get('grant_type') === 'refresh_token') {
        const grant = refreshTokens.get(form.get('refresh_token') ?? '')
        if (!grant) return json(400, { error: 'invalid_grant', error_description: 'Refresh token is invalid', log_id: 'fake' })
        refreshTokens.delete(form.get('refresh_token') ?? '')
        return issue(grant.account, grant.scopes)
      }
      return json(400, { error: 'unsupported_grant_type', log_id: 'fake' })
    }

    // Revoking disconnects the app from the account: every token for it stops working.
    if (req.method === 'POST' && url.pathname === '/v2/oauth/revoke/') {
      const form = new URLSearchParams(await body(req))
      const revokedAccount = accessTokens.get(form.get('token') ?? '')
      if (!form.get('client_key') || !form.get('client_secret') || !revokedAccount) {
        return json(400, { error: 'invalid_request', error_description: 'The request parameters are malformed.', log_id: 'fake' })
      }
      for (const [token, a] of accessTokens) if (a === revokedAccount) accessTokens.delete(token)
      for (const [token, g] of refreshTokens) if (g.account === revokedAccount) refreshTokens.delete(token)
      revoked.push(revokedAccount)
      return json(200, {})
    }

    if (req.method === 'GET' && url.pathname === '/__fake/revoked') return json(200, revoked)

    if (req.method === 'GET' && url.pathname.startsWith('/__fake/cover/')) {
      return { status: 200, type: 'image/png', body: FAKE_COVER }
    }

    const account = accessTokens.get((req.headers.authorization ?? '').replace(/^Bearer /, ''))
    const fields = (q.get('fields') ?? '').split(',')
    const pick = (all: Record<string, unknown>) => Object.fromEntries(fields.filter((f) => f in all).map((f) => [f, all[f]]))
    const invalidToken = () => json(401, { data: {}, error: { code: 'access_token_invalid', message: '', log_id: 'fake' } })

    if (req.method === 'POST' && url.pathname === '/v2/video/list/') {
      if (!account) return invalidToken()
      const { cursor, max_count = 10 } = JSON.parse((await body(req)) || '{}') as { cursor?: number; max_count?: number }
      if (max_count > 20) return json(400, { data: {}, error: { code: 'invalid_params', message: '', log_id: 'fake' } })
      // TikTok's cursor is a create time in milliseconds; the page holds videos older than it.
      const older = fakeVideos(account).filter((v) => cursor === undefined || v.create_time * 1000 < cursor)
      const page = older.slice(0, max_count)
      return json(200, {
        data: {
          videos: page.map(pick),
          cursor: (page.at(-1)?.create_time ?? 0) * 1000,
          has_more: older.length > page.length,
        },
        error: { code: 'ok', message: '', log_id: 'fake' },
      })
    }

    if (req.method === 'GET' && url.pathname === '/v2/user/info/') {
      if (!account) return invalidToken()
      return json(200, {
        data: { user: pick({ ...FAKE_TIKTOK_ACCOUNTS[account], avatar_url: null }) },
        error: { code: 'ok', message: '', log_id: 'fake' },
      })
    }

    return json(404, { error: 'not_found' })
  }

  const server = createServer((req, res) => {
    handle(req)
      .then((r) => {
        res.writeHead(r.status, 'location' in r ? { location: r.location } : { 'content-type': r.type })
        res.end('body' in r ? r.body : undefined)
      })
      .catch((error: unknown) => {
        res.writeHead(500).end(String(error))
      })
  })
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

function body(req: IncomingMessage) {
  return new Promise<string>((resolve) => {
    let data = ''
    req.on('data', (chunk: Buffer) => (data += chunk.toString()))
    req.on('end', () => resolve(data))
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startFakeTiktok()
  console.log(`Fake TikTok on http://localhost:${FAKE_TIKTOK_PORT}`)
}
