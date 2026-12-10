// A stand-in for TikTok's OAuth, user-info, video-list and Content Posting (Direct Post of a video or photos) endpoints,
// for local development and verify:flow.
// TikTok only redirects to registered https URLs, so the real one can't be used from localhost.
// Point TIKTOK_AUTH_ORIGIN and TIKTOK_API_ORIGIN in .dev.vars at it. Usage: npm run fake:tiktok
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'

// FAKE_PORT_BASE moves all four fakes (base+1..base+4), so two checkouts can verify at once.
export const FAKE_TIKTOK_PORT = Number(process.env.FAKE_PORT_BASE ?? 3100) + 1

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

/** What creator_info reports. Dana has Stitch turned off, so the form must grey it out. */
const CREATOR_SETTINGS: Record<AccountKey, { comment_disabled: boolean; duet_disabled: boolean; stitch_disabled: boolean }> = {
  dana: { comment_disabled: false, duet_disabled: false, stitch_disabled: true },
  cooks: { comment_disabled: false, duet_disabled: false, stitch_disabled: false },
}
const PRIVACY_OPTIONS = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY']

/** Each Direct Post the fake received, for verify:flow to compare with what the creator chose. A photo post has no
 *  upload (size 0): `photos` is what the fake pulled from its URLs, in order, once the pull ends. */
export type FakeTiktokPost = {
  publishId: string
  account: AccountKey
  postInfo: Record<string, unknown>
  size: number
  received: Buffer[]
  contentType: string | undefined
  statusChecks: number
  photos?: { url: string; bytes: Buffer; contentType: string | null }[]
  /** A photo post's pull: running, done, or the fail_reason TikTok reports. */
  pull?: 'downloading' | 'done' | 'photo_pull_failed' | 'file_format_check_failed'
}
export const FAKE_TIKTOK_POSTS: FakeTiktokPost[] = []
export const fakeTiktokPostId = (publishId: string) => `73000000000000000${publishId.split('.').at(-1)!.padStart(2, '0')}`

/** Domains verified for the fake app, as under Manage URL properties: a domain covers its subdomains. localhost
 *  stands in for the app's origin in development, where http is allowed too. */
export const FAKE_TIKTOK_VERIFIED_DOMAINS = ['glendy.ai', 'localhost']

/** Why TikTok refuses a photo URL at content/init, or null. https://developers.tiktok.com/docs/en/content-posting-api-media-transfer-guide */
function photoUrlProblem(raw: unknown, verified: readonly string[]) {
  const url = URL.parse(String(raw))
  if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost'))) return 'invalid_param'
  return verified.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`)) ? null : 'url_ownership_unverified'
}

/** Pulls a photo post's images in order, without following redirects, as TikTok does. JPEG and WebP only. */
async function pullPhotos(post: FakeTiktokPost, urls: string[]) {
  const photos: NonNullable<FakeTiktokPost['photos']> = []
  for (const url of urls) {
    const response = await fetch(url, { redirect: 'error' }).catch(() => null)
    if (!response?.ok) return void (post.pull = 'photo_pull_failed')
    const contentType = response.headers.get('content-type')
    photos.push({ url, bytes: Buffer.from(await response.arrayBuffer()), contentType })
    if (contentType !== 'image/jpeg' && contentType !== 'image/webp') return void (post.pull = 'file_format_check_failed')
  }
  post.photos = photos
  post.pull = 'done'
}

export function startFakeTiktok(port = FAKE_TIKTOK_PORT, { verifiedDomains = FAKE_TIKTOK_VERIFIED_DOMAINS } = {}): Promise<Server> {
  const codes = new Map<string, { account: AccountKey; scopes: string[] }>()
  const accessTokens = new Map<string, { account: AccountKey; scopes: string[] }>()
  const refreshTokens = new Map<string, { account: AccountKey; scopes: string[] }>()
  const revoked: AccountKey[] = []
  let issued = 0

  const json = (status: number, body: unknown) => ({ status, type: 'application/json', body: JSON.stringify(body) })
  const redirectTo = (location: string) => ({ status: 302, location })

  function issue(account: AccountKey, scopes: string[]) {
    issued++
    const access = `act.${account}.${issued}`
    const refresh = `rft.${account}.${issued}`
    accessTokens.set(access, { account, scopes })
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
      const revokedAccount = accessTokens.get(form.get('token') ?? '')?.account
      if (!form.get('client_key') || !form.get('client_secret') || !revokedAccount) {
        return json(400, { error: 'invalid_request', error_description: 'The request parameters are malformed.', log_id: 'fake' })
      }
      for (const [token, g] of accessTokens) if (g.account === revokedAccount) accessTokens.delete(token)
      for (const [token, g] of refreshTokens) if (g.account === revokedAccount) refreshTokens.delete(token)
      revoked.push(revokedAccount)
      return json(200, {})
    }

    if (req.method === 'GET' && url.pathname === '/__fake/revoked') return json(200, revoked)

    if (req.method === 'GET' && url.pathname.startsWith('/__fake/cover/')) {
      return { status: 200, type: 'image/png', body: FAKE_COVER }
    }

    const grant = accessTokens.get((req.headers.authorization ?? '').replace(/^Bearer /, ''))
    const account = grant?.account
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
      // Like TikTok, a field the token's scopes don't cover is refused.
      const needs: Record<string, string> = { username: 'user.info.profile', bio_description: 'user.info.profile', profile_deep_link: 'user.info.profile', is_verified: 'user.info.profile', follower_count: 'user.info.stats', following_count: 'user.info.stats', likes_count: 'user.info.stats', video_count: 'user.info.stats' }
      if (fields.some((f) => needs[f] && !grant?.scopes.includes(needs[f]))) return json(401, { error: { code: 'scope_not_authorized', message: '', log_id: 'fake' } })
      return json(200, {
        data: { user: pick({ ...FAKE_TIKTOK_ACCOUNTS[account], avatar_url: null }) },
        error: { code: 'ok', message: '', log_id: 'fake' },
      })
    }

    const apiOk = (data: unknown) => json(200, { data, error: { code: 'ok', message: '', log_id: 'fake' } })
    const apiError = (status: number, code: string) => json(status, { error: { code, message: '', log_id: 'fake' } })
    const publishPath = url.pathname.startsWith('/v2/post/publish/')
    if (publishPath && (!account || !grant)) return invalidToken()
    if (publishPath && !grant!.scopes.includes('video.publish')) return apiError(401, 'scope_not_authorized')

    if (req.method === 'POST' && url.pathname === '/v2/post/publish/creator_info/query/') {
      const a = FAKE_TIKTOK_ACCOUNTS[account!]
      return apiOk({
        creator_avatar_url: null,
        creator_username: a.username,
        creator_nickname: a.display_name,
        privacy_level_options: PRIVACY_OPTIONS,
        ...CREATOR_SETTINGS[account!],
        max_video_post_duration_sec: 600,
      })
    }

    if (req.method === 'POST' && url.pathname === '/v2/post/publish/video/init/') {
      const { post_info: postInfo, source_info: source } = JSON.parse(await body(req)) as {
        post_info: Record<string, unknown>
        source_info: { source: string; video_size: number; chunk_size: number; total_chunk_count: number }
      }
      if (!PRIVACY_OPTIONS.includes(String(postInfo.privacy_level))) return apiError(403, 'privacy_level_option_mismatch')
      const { video_size: size, chunk_size: chunk, total_chunk_count: count } = source
      // TikTok's rule: whole if under 5 MB, else 5 to 64 MB chunks with the remainder in the last one.
      const validChunks = count === Math.floor(size / chunk) && (count === 1 ? chunk === size : chunk >= 5_000_000 && chunk <= 64_000_000)
      if (source.source !== 'FILE_UPLOAD' || !validChunks) return apiError(400, 'invalid_params')
      const publishId = `v_pub_file~v2.${FAKE_TIKTOK_POSTS.length + 1}`
      FAKE_TIKTOK_POSTS.push({ publishId, account: account!, postInfo, size, received: [], contentType: undefined, statusChecks: 0 })
      return apiOk({ publish_id: publishId, upload_url: `http://${req.headers.host}/__fake/upload/${encodeURIComponent(publishId)}` })
    }

    // A photo post: only PULL_FROM_URL, 1 to 35 images from verified domains. TikTok starts the post here.
    // https://developers.tiktok.com/docs/en/content-posting-api-reference-photo-post
    if (req.method === 'POST' && url.pathname === '/v2/post/publish/content/init/') {
      const request = JSON.parse(await body(req)) as {
        post_info?: Record<string, unknown>
        source_info?: { source?: string; photo_images?: unknown[]; photo_cover_index?: number }
        post_mode?: string
        media_type?: string
      }
      const postInfo = request.post_info ?? {}
      const images = request.source_info?.photo_images ?? []
      const cover = request.source_info?.photo_cover_index ?? -1
      if (
        request.media_type !== 'PHOTO' ||
        request.post_mode !== 'DIRECT_POST' ||
        request.source_info?.source !== 'PULL_FROM_URL' ||
        images.length < 1 ||
        images.length > 35 ||
        cover < 0 ||
        cover >= images.length ||
        String(postInfo.title ?? '').length > 90 ||
        String(postInfo.description ?? '').length > 4000 ||
        'disable_duet' in postInfo ||
        'disable_stitch' in postInfo
      ) {
        return apiError(400, 'invalid_param')
      }
      if (!PRIVACY_OPTIONS.includes(String(postInfo.privacy_level))) return apiError(403, 'privacy_level_option_mismatch')
      const refused = images.map((image) => photoUrlProblem(image, verifiedDomains)).find(Boolean)
      if (refused) return apiError(refused === 'invalid_param' ? 400 : 403, refused)
      const post: FakeTiktokPost = {
        publishId: `p_pub_url~v2.${FAKE_TIKTOK_POSTS.length + 1}`,
        account: account!,
        postInfo,
        size: 0,
        received: [],
        contentType: undefined,
        statusChecks: 0,
        pull: 'downloading',
      }
      FAKE_TIKTOK_POSTS.push(post)
      void pullPhotos(post, images.map(String))
      return apiOk({ publish_id: post.publishId })
    }

    if (req.method === 'POST' && url.pathname === '/v2/post/publish/status/fetch/') {
      const { publish_id } = JSON.parse(await body(req)) as { publish_id: string }
      const post = FAKE_TIKTOK_POSTS.find((p) => p.publishId === publish_id && p.account === account)
      if (!post) return apiError(400, 'invalid_publish_id')
      if (post.pull === 'downloading') return apiOk({ status: 'PROCESSING_DOWNLOAD' })
      if (post.pull && post.pull !== 'done') return apiOk({ status: 'FAILED', fail_reason: post.pull })
      const uploaded = post.received.reduce((n, b) => n + b.length, 0)
      if (uploaded < post.size) return apiOk({ status: 'PROCESSING_UPLOAD', uploaded_bytes: uploaded })
      // Processing takes one more check, so the Workflow's polling is exercised.
      if (post.statusChecks++ === 0) return apiOk(post.pull ? { status: 'PROCESSING_DOWNLOAD' } : { status: 'PROCESSING_UPLOAD', uploaded_bytes: uploaded })
      const isPublic = post.postInfo.privacy_level === 'PUBLIC_TO_EVERYONE'
      const done = apiOk({ status: 'PUBLISH_COMPLETE', ...(isPublic ? { publicaly_available_post_id: ['ID'] } : {}) })
      // A bare 19-digit id, as TikTok sends it: above Number.MAX_SAFE_INTEGER.
      return { ...done, body: done.body.replace('["ID"]', `[${fakeTiktokPostId(post.publishId)}]`) }
    }

    return json(404, { error: 'not_found' })
  }

  /** Chunked PUTs to the upload URL, in order, as TikTok's media transfer guide describes. */
  async function upload(req: IncomingMessage) {
    const id = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname.replace('/__fake/upload/', ''))
    const post = FAKE_TIKTOK_POSTS.find((p) => p.publishId === id)
    if (!post) return { status: 404, type: 'text/plain', body: '' }
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(req.headers['content-range']))
    const chunk = await buffer(req)
    const at = post.received.reduce((n, b) => n + b.length, 0)
    if (!range || Number(range[1]) !== at || Number(range[2]) - Number(range[1]) + 1 !== chunk.length || Number(range[3]) !== post.size) {
      return { status: 416, type: 'text/plain', body: '' }
    }
    post.contentType = req.headers['content-type']
    post.received.push(chunk)
    return { status: at + chunk.length === post.size ? 201 : 206, type: 'text/plain', body: '' }
  }

  const server = createServer((req, res) => {
    void (req.method === 'PUT' && req.url?.startsWith('/__fake/upload/') ? upload(req) : handle(req))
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
