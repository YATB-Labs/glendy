// A stand-in for Google's OAuth, the YouTube Data API (channels, playlistItems, videos, resumable uploads, thumbnails) and
// the YouTube Analytics API (shares by video), for local development and verify:flow. One server for all of Google's hosts: the paths don't collide.
// Point YOUTUBE_API_BASE_URL in .dev.vars at it. Usage: npm run fake:youtube
import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { fileURLToPath } from 'node:url'
import { FAKE_COVER } from './fake-tiktok.ts'

// With the other fakes: FAKE_PORT_BASE moves them all (fake-tiktok.ts).
export const FAKE_YOUTUBE_PORT = Number(process.env.FAKE_PORT_BASE ?? 3100) + 5

/** `nobody` is a Google account without a channel. */
export const FAKE_YOUTUBE_CHANNELS = {
  dana: { id: 'UCdana', title: 'Dana Kim', customUrl: '@danakim', description: 'Dana Kim makes videos', subscribers: 12_300, hidden: false, videos: 53 },
  cooks: { id: 'UCcooks', title: 'Dana Cooks', customUrl: '@danacooks', description: '', subscribers: 90, hidden: true, videos: 0 },
  nobody: null,
} as const
type AccountKey = keyof typeof FAKE_YOUTUBE_CHANNELS

const NEWEST = Date.UTC(2026, 10, 1)
const HIDDEN = [
  { id: 'dana-private', status: { privacyStatus: 'private', uploadStatus: 'processed' }, live: 'none' },
  { id: 'dana-premiere', status: { privacyStatus: 'public', uploadStatus: 'processed' }, live: 'upcoming' },
]

/** The channel's uploads, newest first, one a day back from November 1, 2026. Dana's two newest aren't public videos. */
export function fakeUploads(account: AccountKey, origin = `http://localhost:${FAKE_YOUTUBE_PORT}`) {
  const channel = FAKE_YOUTUBE_CHANNELS[account]
  if (!channel?.videos) return []
  const video = (id: string, i: number, status: object, live: string) => ({
    id,
    snippet: {
      publishedAt: new Date(NEWEST - i * 86_400_000).toISOString(),
      channelId: channel.id,
      title: `YouTube video ${i}`,
      description: `The description of video ${i}`,
      liveBroadcastContent: live,
      thumbnails: Object.fromEntries(['default', 'medium', 'high', 'maxres'].map((size) => [size, { url: `${origin}/__fake/cover/${id}-${size}.png` }])),
    },
    contentDetails: { duration: i === 1 ? 'PT1H2M3S' : `PT${15 + i}S` },
    status,
    // Strings, as YouTube sends them. Video 2 hides its likes and has comments turned off.
    statistics: { viewCount: String(1000 * (i + 1)), ...(i === 2 ? {} : { likeCount: String(100 * (i + 1)), commentCount: String(10 * (i + 1)) }) },
  })
  return [
    ...HIDDEN.map((h, i) => video(h.id, -1 - i, h.status, h.live)),
    ...Array.from({ length: channel.videos }, (_, i) => video(`dana-video-${i}`, i, { privacyStatus: 'public', uploadStatus: 'processed' }, 'none')),
  ]
}

type Grant = { account: AccountKey; scopes: string[] }
const READ = 'https://www.googleapis.com/auth/youtube.readonly'
const UPLOAD = 'https://www.googleapis.com/auth/youtube.upload'
const ANALYTICS = 'https://www.googleapis.com/auth/yt-analytics.readonly'

/** A video sent with a resumable upload, as GET /__fake/videos lists it. */
export type FakeYoutubeVideo = {
  id: string
  account: AccountKey
  title: string
  description: string
  privacyStatus: string
  madeForKids: boolean
  size: number
  /** The bytes received so far, and how many requests brought them. */
  received: number
  parts: number
  sha256: string | null
  thumbnailBytes: number | null
  /** How often its status was read: YouTube is still processing it the first time. */
  checks: number
}

export function startFakeYoutube(port = FAKE_YOUTUBE_PORT): Promise<Server> {
  const codes = new Map<string, Grant>()
  const accessTokens = new Map<string, Grant>()
  const refreshTokens = new Map<string, Grant>()
  const revoked: AccountKey[] = []
  const videos: (FakeYoutubeVideo & { file: Buffer[] })[] = []
  let issued = 0

  const json = (status: number, body: unknown) => ({ status, type: 'application/json', body: JSON.stringify(body) })
  const redirectTo = (location: string) => ({ status: 302, location })
  const apiError = (code: number, reason: string) => json(code, { error: { code, message: reason, errors: [{ domain: 'global', reason, message: reason }] } })

  function issue(grant: Grant, withRefresh: boolean) {
    issued++
    const access = `ya29.${grant.account}.${issued}`
    accessTokens.set(access, grant)
    const refresh = `1//${grant.account}.${issued}`
    if (withRefresh) refreshTokens.set(refresh, grant)
    return json(200, {
      access_token: access,
      expires_in: 3599,
      // Only with the consent screen, never on a refresh.
      ...(withRefresh ? { refresh_token: refresh } : {}),
      scope: grant.scopes.join(' '),
      token_type: 'Bearer',
    })
  }

  async function handle(req: IncomingMessage) {
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`)
    const q = url.searchParams

    if (req.method === 'GET' && url.pathname === '/o/oauth2/v2/auth') {
      const hidden = ['redirect_uri', 'state', 'access_type', 'prompt']
        .map((k) => `<input type="hidden" name="${k}" value="${escape(q.get(k) ?? '')}">`)
        .join('')
      const scopes = (q.get('scope') ?? '')
        .split(' ')
        .map((s) => `<label><input type="checkbox" name="scope" value="${escape(s)}" checked> ${escape(s)}</label><br>`)
        .join('')
      const accounts = Object.entries(FAKE_YOUTUBE_CHANNELS)
        .map(([key, c]) => `<button name="account" value="${key}">${c ? `Continue as ${c.customUrl}` : 'Continue without a channel'}</button>`)
        .join(' ')
      return {
        status: 200,
        type: 'text/html',
        body: `<!doctype html><title>Fake Google</title><h1>Fake Google</h1>
<form action="/__fake/decide">${hidden}${scopes}${accounts} <button name="cancel" value="1">Cancel</button></form>`,
      }
    }

    if (req.method === 'GET' && url.pathname === '/__fake/decide') {
      const back = new URL(q.get('redirect_uri') ?? '')
      back.searchParams.set('state', q.get('state') ?? '')
      if (q.get('cancel')) {
        back.searchParams.set('error', 'access_denied')
        return redirectTo(back.toString())
      }
      const code = `4/${crypto.randomUUID()}`
      codes.set(code, { account: q.get('account') as AccountKey, scopes: q.getAll('scope') })
      back.searchParams.set('code', code)
      back.searchParams.set('scope', q.getAll('scope').join(' '))
      return redirectTo(back.toString())
    }

    if (req.method === 'POST' && url.pathname === '/token') {
      const form = new URLSearchParams(await body(req))
      if (!form.get('client_id') || !form.get('client_secret')) return json(401, { error: 'invalid_client' })
      const code = form.get('code') ?? ''
      const isCode = form.get('grant_type') === 'authorization_code'
      const grant = isCode ? codes.get(code) : refreshTokens.get(form.get('refresh_token') ?? '')
      codes.delete(code)
      return grant ? issue(grant, isCode) : json(400, { error: 'invalid_grant', error_description: 'Bad Request' })
    }

    // Google takes either token and ends every grant the account gave the project.
    if (req.method === 'POST' && url.pathname === '/revoke') {
      const token = new URLSearchParams(await body(req)).get('token') ?? ''
      const account = (accessTokens.get(token) ?? refreshTokens.get(token))?.account
      if (!account) return json(400, { error: 'invalid_token' })
      for (const tokens of [accessTokens, refreshTokens]) for (const [t, g] of tokens) if (g.account === account) tokens.delete(t)
      revoked.push(account)
      return json(200, {})
    }

    if (req.method === 'GET' && url.pathname === '/__fake/revoked') return json(200, revoked)
    if (req.method === 'GET' && url.pathname === '/__fake/videos') return json(200, videos.map(({ file: _, ...video }) => video))
    if (req.method === 'GET' && /^\/__fake\/(cover|avatar)\//.test(url.pathname)) return { status: 200, type: 'image/png', body: FAKE_COVER }

    const grant = accessTokens.get((req.headers.authorization ?? '').replace(/^Bearer /, ''))
    if (!grant) return apiError(401, 'authError')
    const channel = FAKE_YOUTUBE_CHANNELS[grant.account]
    const uploads = fakeUploads(grant.account, url.origin)

    if (url.pathname.startsWith('/upload/')) {
      if (!grant.scopes.includes(UPLOAD)) return apiError(403, 'insufficientPermissions')
      const sent = await bytes(req)
      if (url.pathname === '/upload/youtube/v3/thumbnails/set') {
        const video = videos.find((v) => v.id === q.get('videoId'))
        if (!video) return apiError(404, 'videoNotFound')
        video.thumbnailBytes = sent.length
        return json(200, { kind: 'youtube#thumbnailSetResponse' })
      }
      if (url.pathname !== '/upload/youtube/v3/videos' || q.get('uploadType') !== 'resumable') return apiError(400, 'badRequest')
      if (req.method === 'POST') {
        const { snippet, status } = JSON.parse(sent.toString()) as { snippet: { title: string; description: string }; status: { privacyStatus: string; selfDeclaredMadeForKids: boolean } }
        if (!snippet.title.trim() || snippet.title.length > 100 || /[<>]/.test(snippet.title)) return apiError(400, 'invalidTitle')
        if (Buffer.byteLength(snippet.description) > 5000 || /[<>]/.test(snippet.description)) return apiError(400, 'invalidDescription')
        const id = `short-${videos.length + 1}`
        const size = Number(req.headers['x-upload-content-length'])
        videos.push({ id, account: grant.account, ...snippet, privacyStatus: status.privacyStatus, madeForKids: status.selfDeclaredMadeForKids, size, received: 0, parts: 0, sha256: null, thumbnailBytes: null, checks: 0, file: [] })
        return { status: 200, location: `${url.origin}/upload/youtube/v3/videos?uploadType=resumable&upload_id=${id}` }
      }
      const video = videos.find((v) => v.id === q.get('upload_id'))
      const range = /^bytes (?:\*|(\d+)-(\d+))\/(\d+)$/.exec(String(req.headers['content-range']))
      if (!video || !range) return apiError(video ? 400 : 404, video ? 'badContentRange' : 'notFound')
      if (range[1] !== undefined) {
        const [from, to] = [Number(range[1]), Number(range[2])]
        const last = to + 1 === video.size
        // Every part but the last is a multiple of 256 KiB and starts where the one before it ended.
        if (from !== video.received || sent.length !== to - from + 1 || (!last && sent.length % (256 * 1024))) return apiError(400, 'badContentRange')
        video.file.push(sent)
        video.received += sent.length
        video.parts++
        if (last) video.sha256 = createHash('sha256').update(Buffer.concat(video.file)).digest('hex')
      }
      if (video.sha256) return json(200, { kind: 'youtube#video', id: video.id })
      return { status: 308, headers: video.received ? { range: `bytes=0-${video.received - 1}` } : {} }
    }

    if (url.pathname.startsWith('/youtube/v3/') && !grant.scopes.includes(READ)) return apiError(403, 'insufficientPermissions')

    if (url.pathname === '/youtube/v3/channels') {
      if (q.get('mine') !== 'true') return apiError(400, 'missingRequiredParameter')
      // YouTube leaves `items` out when there are none.
      if (!channel) return json(200, { kind: 'youtube#channelListResponse', pageInfo: { totalResults: 0, resultsPerPage: 5 } })
      return json(200, {
        items: [
          {
            id: channel.id,
            snippet: { title: channel.title, description: channel.description, customUrl: channel.customUrl, thumbnails: { high: { url: `${url.origin}/__fake/avatar/${grant.account}.png` } } },
            statistics: { viewCount: '1000', subscriberCount: String(channel.subscribers), hiddenSubscriberCount: channel.hidden, videoCount: String(channel.videos) },
            contentDetails: { relatedPlaylists: { likes: 'LL', uploads: `UU${channel.id.slice(2)}` } },
          },
        ],
      })
    }

    if (url.pathname === '/youtube/v3/playlistItems') {
      if (!channel || q.get('playlistId') !== `UU${channel.id.slice(2)}` || !uploads.length) return apiError(404, 'playlistNotFound')
      const start = Number(q.get('pageToken') ?? 0)
      const size = Number(q.get('maxResults') ?? 5)
      if (size > 50) return apiError(400, 'invalidValue')
      return json(200, {
        ...(start + size < uploads.length ? { nextPageToken: String(start + size) } : {}),
        items: uploads.slice(start, start + size).map((v, i) => ({ snippet: { position: start + i, title: v.snippet.title, resourceId: { kind: 'youtube#video', videoId: v.id } } })),
      })
    }

    if (url.pathname === '/youtube/v3/videos') {
      const ids = (q.get('id') ?? '').split(',')
      if (ids.length > 50) return apiError(400, 'invalidFilters')
      const posted = videos.find((v) => v.sha256 && v.id === ids[0])
      if (posted) return json(200, { items: [{ id: posted.id, status: { uploadStatus: posted.checks++ ? 'processed' : 'uploaded', privacyStatus: posted.privacyStatus } }] })
      return json(200, { items: uploads.filter((v) => ids.includes(v.id)) })
    }

    if (url.pathname === '/v2/reports') {
      if (!grant.scopes.includes(ANALYTICS)) return apiError(403, 'insufficientPermissions')
      if (q.get('ids') !== 'channel==MINE' || q.get('dimensions') !== 'video' || !q.get('sort') || Number(q.get('maxResults')) > 200) return apiError(400, 'badRequest')
      const ids = (q.get('filters') ?? '').replace('video==', '').split(',')
      // Runs days behind, so the newest video has no row.
      const rows = uploads.filter((v) => ids.includes(v.id) && /video-[1-9]/.test(v.id)).map((v) => [v.id, Number(v.statistics.viewCount) - 5, Number(v.id.split('-').at(-1))])
      return json(200, { kind: 'youtubeAnalytics#resultTable', columnHeaders: [{ name: 'video' }, { name: 'views' }, { name: 'shares' }], ...(rows.length ? { rows } : {}) })
    }

    return json(404, { error: 'not_found' })
  }

  const server = createServer((req, res) => {
    void handle(req)
      .then((r) => {
        res.writeHead(r.status, 'location' in r ? { location: r.location } : 'headers' in r ? r.headers : { 'content-type': r.type })
        res.end('body' in r ? r.body : undefined)
      })
      .catch((error: unknown) => {
        res.writeHead(500).end(String(error))
      })
  })
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

async function bytes(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}
const body = async (req: IncomingMessage) => (await bytes(req)).toString()

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startFakeYoutube()
  console.log(`Fake YouTube on http://localhost:${FAKE_YOUTUBE_PORT}`)
}
