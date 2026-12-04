// A stand-in for Facebook Login for Business and the Graph API (Instagram accounts and Facebook Pages), for local
// development and verify:flow. Meta only redirects to registered https URLs, so the real one can't be used from
// localhost. Point META_AUTH_ORIGIN and META_GRAPH_ORIGIN in .dev.vars at it. Usage: npm run fake:meta
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { FAKE_COVER } from './fake-tiktok.ts'

export const FAKE_META_PORT = 3102

// Instagram account ids are above Number.MAX_SAFE_INTEGER and are sent unquoted here, to prove they survive.
export const FAKE_INSTAGRAM_ACCOUNTS = {
  studio: { id: '17841400123456789', username: 'dana.studio', name: 'Dana Studio', biography: 'Studio vlogs', followers_count: 12_300, follows_count: 210, media_count: 30 },
  makes: { id: '17841400123456790', username: 'dana.makes', name: 'Dana Makes', biography: '', followers_count: 950, follows_count: 33, media_count: 3 },
} as const
export const FAKE_PAGES = {
  bakery: { id: '61550000000001', name: "Dana's Bakery", username: 'danasbakery', link: 'https://www.facebook.com/danasbakery', about: 'Fresh bread daily', followers_count: 5_400, fan_count: 5_100 },
} as const
type Asset = { kind: 'instagram'; key: keyof typeof FAKE_INSTAGRAM_ACCOUNTS } | { kind: 'page'; key: keyof typeof FAKE_PAGES }

/** The permissions each fake login configuration asks for, as in .dev.vars.example and docs/app-review/meta.md. Any
 *  other id is the Instagram view-and-post one. */
const BASIC = 'instagram_basic'
const INSIGHTS = 'instagram_manage_insights'
const PUBLISH = 'instagram_content_publish'
const COMMENTS = ['instagram_manage_comments', 'instagram_manage_messages']
export const FAKE_META_CONFIGS: Record<string, { pages: boolean; permissions: string[] }> = {
  'fake-instagram-view-config': { pages: false, permissions: [BASIC, INSIGHTS] },
  'fake-instagram-publish-config': { pages: false, permissions: [BASIC, PUBLISH] },
  'fake-instagram-config': { pages: false, permissions: [BASIC, PUBLISH, INSIGHTS] },
  'fake-instagram-comments-config': { pages: false, permissions: [BASIC, ...COMMENTS] },
  'fake-instagram-view-comments-config': { pages: false, permissions: [BASIC, INSIGHTS, ...COMMENTS] },
  'fake-instagram-publish-comments-config': { pages: false, permissions: [BASIC, PUBLISH, ...COMMENTS] },
  'fake-instagram-view-publish-comments-config': { pages: false, permissions: [BASIC, PUBLISH, INSIGHTS, ...COMMENTS] },
  'fake-pages-config': { pages: true, permissions: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management'] },
}
const ALL_PERMISSIONS = [...new Set(Object.values(FAKE_META_CONFIGS).flatMap((c) => c.permissions))]

const NEWEST = Date.UTC(2026, 10, 1)
const graphTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+0000')
const IG_TYPES = ['VIDEO', 'IMAGE', 'CAROUSEL_ALBUM'] as const

/** An Instagram account's media, newest first: a reel, an image and a carousel in turn, one a day. */
export function fakeInstagramMedia(key: keyof typeof FAKE_INSTAGRAM_ACCOUNTS, port = FAKE_META_PORT) {
  const { id, media_count } = FAKE_INSTAGRAM_ACCOUNTS[key]
  return Array.from({ length: media_count }, (_, i) => {
    const type = IG_TYPES[i % 3]
    const cover = `http://localhost:${port}/__fake/cover/${id}-${i}.png?oe=7FFFFFFF`
    return {
      id: `${id}${String(i).padStart(3, '0')}`,
      caption: `Post ${i}`,
      media_type: type,
      media_product_type: type === 'VIDEO' ? 'REELS' : 'FEED',
      permalink: `https://www.instagram.com/p/fake${id.slice(-4)}${i}/`,
      ...(type === 'VIDEO' ? { thumbnail_url: cover, media_url: `http://localhost:${port}/__fake/video.mp4` } : { media_url: cover }),
      timestamp: graphTime(NEWEST - i * 86_400_000),
      like_count: 10 * (i + 1),
      comments_count: i + 1,
    }
  })
}

/** A Page's published posts, newest first: a photo, a link, a text post and an album. */
export function fakePagePosts(key: keyof typeof FAKE_PAGES, port = FAKE_META_PORT) {
  const { id } = FAKE_PAGES[key]
  const kinds = ['photo', 'link', null, 'album'] as const
  return kinds.map((kind, i) => ({
    id: `${id}_${100 + i}`,
    permalink_url: `https://www.facebook.com/${id}/posts/${100 + i}`,
    created_time: graphTime(NEWEST - i * 86_400_000),
    message: `Page post ${i}`,
    ...(kind ? { attachments: { data: [{ media_type: kind }] } } : {}),
    ...(kind === 'photo' || kind === 'album' ? { full_picture: `http://localhost:${port}/__fake/cover/${id}-${i}.png` } : {}),
    ...(i === 0 ? { shares: { count: 3 } } : {}),
    reactions: { data: [], summary: { total_count: 5 * (i + 1) } },
    comments: { data: [], summary: { total_count: i } },
  }))
}

/** A Graph-style page of `items` starting after `after`. */
function paged<T extends { id: string }>(items: T[], after: string | null, limit: number) {
  const start = after ? items.findIndex((x) => x.id === after) + 1 : 0
  const data = items.slice(start, start + limit)
  const more = start + limit < items.length
  return {
    data,
    paging: {
      cursors: { before: data[0]?.id ?? '', after: data.at(-1)?.id ?? '' },
      ...(more ? { next: `https://graph.facebook.com/next?after=${data.at(-1)?.id}` } : {}),
    },
  }
}

/** Each post the fake published, with the bytes it fetched from the URL Glendy gave it, for verify:flow. */
export type FakeMetaPost = {
  kind: 'instagram_image' | 'instagram_reel' | 'page_photo' | 'page_video'
  accountId: string
  id: string
  caption: string
  bytes: Buffer
  contentType: string | null
  permalink: string
}
export const FAKE_META_POSTS: FakeMetaPost[] = []

async function fetchMedia(url: string) {
  try {
    const response = await fetch(url, { redirect: 'error' })
    if (!response.ok) return null
    return { bytes: Buffer.from(await response.arrayBuffer()), contentType: response.headers.get('content-type') }
  } catch {
    return null
  }
}

const bareIds = (json: string) => json.replace(/"id":"(\d{16,})"/g, '"id":$1')

export function startFakeMeta(port = FAKE_META_PORT): Promise<Server> {
  const codes = new Map<string, { assets: Asset[]; permissions: string[] }>()
  const tokens = new Map<string, Asset[]>()
  // What each token was granted, and the app it was issued to, for debug_token and /me/permissions.
  const grants = new Map<string, { permissions: string[]; appId: string }>()
  let debugTokenDown = false
  // Comment auto-replies: each account's subscribed fields, and a switch that fails the next subscribe.
  const subscriptions = new Map<string, string>()
  let failNextSubscribe = false
  const revoked: Asset[][] = []
  type Container = { igId: string; kind: 'image' | 'video'; caption: string; file: { bytes: Buffer; contentType: string | null }; checks: number; status: string }
  const containers = new Map<string, Container>()
  const videos = new Map<string, { post: FakeMetaPost; checks: number }>()
  let lastId = 0
  // 18 digits, above Number.MAX_SAFE_INTEGER, like Graph's ids.
  const newId = () => `17900000000000${String(++lastId).padStart(4, '0')}`

  const json = (status: number, body: unknown) => ({ status, type: 'application/json', body: bareIds(JSON.stringify(body)) })
  const graphError = () => json(400, { error: { message: 'Invalid OAuth access token', type: 'OAuthException', code: 190, fbtrace_id: 'fake' } })

  async function handle(req: IncomingMessage) {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`)
    const q = url.searchParams
    const path = url.pathname.replace(/^\/v\d+\.\d+/, '')
    // Graph takes POST parameters as a form body.
    if (req.method === 'POST') for (const [k, v] of new URLSearchParams(await text(req))) q.set(k, v)

    if (req.method === 'GET' && path === '/dialog/oauth') {
      const hidden = ['redirect_uri', 'state']
        .map((k) => `<input type="hidden" name="${k}" value="${escape(q.get(k) ?? '')}">`)
        .join('')
      const config = FAKE_META_CONFIGS[q.get('config_id') ?? ''] ?? FAKE_META_CONFIGS['fake-instagram-config']
      const choices = config.pages
        ? Object.entries(FAKE_PAGES).map(([k, p]) => `<label><input type="checkbox" name="page" value="${k}" checked> ${escape(p.name)}</label>`)
        : Object.entries(FAKE_INSTAGRAM_ACCOUNTS).map(([k, a]) => `<label><input type="checkbox" name="instagram" value="${k}"> @${a.username}</label>`)
      // Each permission the configuration asks for, on by default. Turning one off makes a partial grant.
      const permissions = config.permissions.map(
        (p) => `<label><input type="checkbox" name="permission" value="${p}" checked> ${p}</label>`,
      )
      return {
        status: 200,
        type: 'text/html',
        body: `<!doctype html><title>Fake Meta</title><h1>Fake Meta</h1><p>client_id: ${escape(q.get('client_id') ?? '')} config_id: ${escape(q.get('config_id') ?? '')}</p>
<form action="/__fake/decide">${hidden}<fieldset><legend>Share</legend>${choices.join('<br>')}</fieldset><fieldset><legend>Permissions</legend>${permissions.join('<br>')}</fieldset><button name="continue" value="1">Continue</button> <button name="cancel" value="1">Cancel</button></form>`,
      }
    }

    if (req.method === 'GET' && path === '/__fake/decide') {
      const back = new URL(q.get('redirect_uri') ?? '')
      back.searchParams.set('state', q.get('state') ?? '')
      if (q.get('cancel')) {
        back.searchParams.set('error', 'access_denied')
        back.searchParams.set('error_reason', 'user_denied')
        return { status: 302, location: back.toString() }
      }
      const code = `code-${crypto.randomUUID()}`
      codes.set(code, {
        assets: [
          ...q.getAll('instagram').map((key) => ({ kind: 'instagram', key }) as Asset),
          ...q.getAll('page').map((key) => ({ kind: 'page', key }) as Asset),
        ],
        // The consent page sends continue=1, so turning every permission off grants none. A test that skips the page
        // grants everything.
        permissions: q.has('permission') || q.has('continue') ? q.getAll('permission') : ALL_PERMISSIONS,
      })
      back.searchParams.set('code', code)
      return { status: 302, location: back.toString() }
    }

    // Test control: debug_token answers with an error until turned back on, to exercise the /me/permissions fallback.
    if (req.method === 'POST' && path === '/__fake/debug-token') {
      debugTokenDown = q.get('down') === '1'
      return json(200, { down: debugTokenDown })
    }

    if (req.method === 'POST' && path === '/__fake/subscribed-apps') {
      failNextSubscribe = q.get('fail') === '1'
      return json(200, { failNext: failNextSubscribe })
    }
    if (req.method === 'GET' && path === '/__fake/subscriptions') return json(200, Object.fromEntries(subscriptions))
    if (req.method === 'DELETE' && path === '/__fake/subscriptions') {
      subscriptions.clear()
      return json(200, {})
    }

    if (req.method === 'GET' && path === '/debug_token') {
      const grant = grants.get(q.get('input_token') ?? '')
      if (debugTokenDown) return json(400, { error: { message: 'An unknown error occurred', type: 'OAuthException', code: 1, fbtrace_id: 'fake' } })
      if (!(q.get('access_token') ?? '').includes('|')) return graphError()
      // Like Graph, an invalid token's answer has no app_id.
      return json(200, { data: grant ? { app_id: grant.appId, type: 'SYSTEM_USER', is_valid: true, scopes: grant.permissions } : { is_valid: false, error: { code: 190, message: 'Invalid OAuth access token' } } })
    }

    if (req.method === 'GET' && path === '/me/permissions') {
      const grant = grants.get(q.get('access_token') ?? '')
      if (!grant) return graphError()
      return json(200, { data: grant.permissions.map((permission) => ({ permission, status: 'granted' })) })
    }

    if (req.method === 'GET' && path === '/oauth/access_token') {
      const issued = codes.get(q.get('code') ?? '')
      if (!issued || !q.get('client_id') || !q.get('client_secret') || !q.get('redirect_uri')) {
        return json(400, { error: { message: 'Invalid verification code format.', type: 'OAuthException', code: 100, fbtrace_id: 'fake' } })
      }
      codes.delete(q.get('code') ?? '')
      const token = `EAAfake.${crypto.randomUUID()}`
      tokens.set(token, issued.assets)
      grants.set(token, { permissions: issued.permissions, appId: q.get('client_id') ?? '' })
      return json(200, { access_token: token, token_type: 'bearer' })
    }

    if (req.method === 'GET' && path === '/oauth/revoke') {
      const assets = tokens.get(q.get('revoke_token') ?? '')
      if (!assets || !q.get('client_id') || !q.get('client_secret') || q.get('access_token') !== q.get('revoke_token')) return graphError()
      tokens.delete(q.get('revoke_token') ?? '')
      grants.delete(q.get('revoke_token') ?? '')
      revoked.push(assets)
      return json(200, { success: 'true' })
    }

    if (req.method === 'GET' && path === '/__fake/revoked') return json(200, revoked)

    if (req.method === 'GET' && path.startsWith('/__fake/cover/')) {
      return { status: 200, type: 'image/png', body: FAKE_COVER }
    }

    const assets = tokens.get(q.get('access_token') ?? '')
    const pageToken = q.get('access_token') ?? ''
    const limit = Number(q.get('limit') ?? 25)
    const fields = (q.get('fields') ?? '').split(',')
    const pick = (all: Record<string, unknown>) => Object.fromEntries(fields.filter((f) => f in all).map((f) => [f, all[f]]))
    const sharedInstagram = (id: string) =>
      Object.entries(FAKE_INSTAGRAM_ACCOUNTS).find(([k, a]) => a.id === id && assets?.some((s) => s.kind === 'instagram' && s.key === k))
    const sharedPage = (id: string) =>
      Object.entries(FAKE_PAGES).find(([k, p]) => p.id === id && assets?.some((s) => s.kind === 'page' && s.key === k))

    const subscribe = /^\/(\d+)\/subscribed_apps$/.exec(path)
    if (req.method === 'POST' && subscribe) {
      if (!sharedInstagram(subscribe[1])) return graphError()
      const granted = grants.get(q.get('access_token') ?? '')?.permissions ?? []
      if (!granted.includes('instagram_manage_comments') || !granted.includes('instagram_manage_messages')) {
        return json(403, { error: { message: '(#10) Application does not have permission for this action', type: 'OAuthException', code: 10, fbtrace_id: 'fake' } })
      }
      if (failNextSubscribe) {
        failNextSubscribe = false
        return json(400, { error: { message: 'An unknown error occurred', type: 'OAuthException', code: 1, fbtrace_id: 'fake' } })
      }
      subscriptions.set(subscribe[1], q.get('subscribed_fields') ?? '')
      return json(200, { success: true })
    }

    const media = /^\/(\d+)\/media$/.exec(path)
    if (req.method === 'GET' && media) {
      const found = sharedInstagram(media[1])
      if (!found) return graphError()
      const items = fakeInstagramMedia(found[0] as keyof typeof FAKE_INSTAGRAM_ACCOUNTS, port)
      return json(200, paged(items, q.get('after'), limit))
    }
    const insights = /^\/(\d+)\/insights$/.exec(path)
    if (req.method === 'GET' && insights) {
      if (!assets) return graphError()
      const n = Number(insights[1].slice(-3)) + 1
      const values = { views: 100 * n, reach: 80 * n, saved: n, shares: 2 * n }
      const metrics = (q.get('metric') ?? '').split(',')
      return json(200, { data: metrics.map((name) => ({ name, period: 'lifetime', values: [{ value: values[name as keyof typeof values] ?? 0 }] })) })
    }
    // Page endpoints answer only to the Page's own token, which the system user token hands out.
    const pagePosts = /^\/(\d+)\/published_posts$/.exec(path)
    if (req.method === 'GET' && pagePosts) {
      const key = Object.entries(FAKE_PAGES).find(([, p]) => pageToken === `PAGEfake.${p.id}`)?.[0]
      if (!key || FAKE_PAGES[key as keyof typeof FAKE_PAGES].id !== pagePosts[1]) return graphError()
      // Like Graph, return only the requested top-level fields ("reactions.summary(...)" asks for "reactions").
      const wanted = new Set((q.get('fields') ?? '').split(/,(?![^{(]*[})])/).map((f) => f.split(/[.{]/)[0]))
      const posts = fakePagePosts(key as keyof typeof FAKE_PAGES, port).map((p) =>
        Object.fromEntries(Object.entries(p).filter(([k]) => wanted.has(k))),
      ) as ReturnType<typeof fakePagePosts>
      return json(200, paged(posts, q.get('after'), limit))
    }
    const fail = (code: number, subcode: number, message: string) =>
      json(400, { error: { message, type: 'OAuthException', code, error_subcode: subcode, fbtrace_id: 'fake' } })
    const igMedia = /^\/(\d+)\/media$/.exec(path)
    if (req.method === 'POST' && igMedia) {
      if (!sharedInstagram(igMedia[1])) return graphError()
      const reel = q.get('media_type') === 'REELS'
      const mediaUrl = reel ? q.get('video_url') : q.get('image_url')
      if (!mediaUrl || (!reel && q.get('media_type'))) return fail(100, 2207023, 'The media type is unknown')
      const file = await fetchMedia(mediaUrl)
      if (!file) return fail(9004, 2207052, 'Media could not be fetched from this URI')
      if (!reel && file.contentType !== 'image/jpeg') return fail(36001, 2207005, 'The image format is not supported')
      const id = newId()
      containers.set(id, { igId: igMedia[1], kind: reel ? 'video' : 'image', caption: q.get('caption') ?? '', file, checks: 0, status: 'IN_PROGRESS' })
      return json(200, { id })
    }
    const igPublish = /^\/(\d+)\/media_publish$/.exec(path)
    if (req.method === 'POST' && igPublish) {
      const container = containers.get(q.get('creation_id') ?? '')
      if (!sharedInstagram(igPublish[1]) || !container || container.igId !== igPublish[1]) return graphError()
      if (container.status !== 'FINISHED') return fail(9007, 2207027, 'Media ID is not available')
      container.status = 'PUBLISHED'
      const id = newId()
      const kind = container.kind === 'video' ? 'instagram_reel' : 'instagram_image'
      const permalink = `https://www.instagram.com/${container.kind === 'video' ? 'reel' : 'p'}/fake${id.slice(-4)}/`
      FAKE_META_POSTS.push({ kind, accountId: container.igId, id, caption: container.caption, ...container.file, permalink })
      return json(200, { id })
    }
    const pageMedia = /^\/(\d+)\/(photos|videos)$/.exec(path)
    if (req.method === 'POST' && pageMedia) {
      if (pageToken !== `PAGEfake.${pageMedia[1]}`) return graphError()
      const file = await fetchMedia(q.get(pageMedia[2] === 'photos' ? 'url' : 'file_url') ?? '')
      if (!file) return fail(pageMedia[2] === 'photos' ? 324 : 389, 0, 'Unable to fetch the file from the URL')
      const id = newId()
      if (pageMedia[2] === 'photos') {
        const postId = `${pageMedia[1]}_${id}`
        FAKE_META_POSTS.push({ kind: 'page_photo', accountId: pageMedia[1], id: postId, caption: q.get('caption') ?? '', ...file, permalink: `https://www.facebook.com/${postId}` })
        return json(200, { id, post_id: postId })
      }
      const post: FakeMetaPost = { kind: 'page_video', accountId: pageMedia[1], id, caption: q.get('description') ?? '', ...file, permalink: `https://www.facebook.com/${pageMedia[1]}/videos/${id}/` }
      videos.set(id, { post, checks: 0 })
      return json(200, { id })
    }
    const node = /^\/(\d+)$/.exec(path)?.[1] ?? ''
    const container = containers.get(node)
    if (req.method === 'GET' && container) {
      if (!sharedInstagram(container.igId)) return graphError()
      // A Reel takes one more check to process, so the Workflow's polling is exercised.
      if (container.status === 'IN_PROGRESS' && (container.kind === 'image' || container.checks++ > 0)) container.status = 'FINISHED'
      return json(200, { status_code: container.status, status: container.status === 'FINISHED' ? 'Finished: Media has been uploaded and it is ready to be published.' : 'In Progress', id: node })
    }
    const published = FAKE_META_POSTS.find((p) => p.id === node && p.kind.startsWith('instagram'))
    if (req.method === 'GET' && published) {
      if (!sharedInstagram(published.accountId)) return graphError()
      return json(200, { permalink: published.permalink, id: node })
    }
    const video = videos.get(node)
    if (req.method === 'GET' && video) {
      if (pageToken !== `PAGEfake.${video.post.accountId}`) return graphError()
      if (video.checks++ === 0) return json(200, { status: { video_status: 'processing', publishing_phase: { status: 'not_started' } }, id: node })
      if (!FAKE_META_POSTS.includes(video.post)) FAKE_META_POSTS.push(video.post)
      return json(200, {
        status: { video_status: 'ready', publishing_phase: { status: 'complete' } },
        permalink_url: new URL(video.post.permalink).pathname,
        id: node,
      })
    }
    const pageNode = /^\/(\d+)$/.exec(path)
    if (req.method === 'GET' && pageNode && sharedPage(pageNode[1])) {
      const p = sharedPage(pageNode[1])![1]
      return json(200, pick({ ...p, access_token: `PAGEfake.${p.id}`, picture: { data: { url: null } } }))
    }
    if (req.method === 'GET' && path === '/me/assigned_instagram_accounts') {
      if (!assets) return graphError()
      const data = assets.flatMap((a) => (a.kind === 'instagram' ? [{ id: FAKE_INSTAGRAM_ACCOUNTS[a.key].id }] : []))
      return json(200, { data, paging: { cursors: { before: 'b', after: 'a' } } })
    }
    if (req.method === 'GET' && path === '/me/accounts') {
      if (!assets) return graphError()
      const data = assets.flatMap((a) => {
        if (a.kind !== 'page') return []
        const p = FAKE_PAGES[a.key]
        return [{ ...p, picture: { data: { url: null } } }]
      })
      return json(200, { data, paging: { cursors: { before: 'b', after: 'a' } } })
    }
    const account = Object.values(FAKE_INSTAGRAM_ACCOUNTS).find((a) => path === `/${a.id}`)
    if (req.method === 'GET' && account) {
      if (!assets?.some((a) => a.kind === 'instagram' && FAKE_INSTAGRAM_ACCOUNTS[a.key].id === account.id)) return graphError()
      const all: Record<string, unknown> = { ...account, profile_picture_url: null }
      const fields = (q.get('fields') ?? '').split(',')
      return json(200, Object.fromEntries(fields.filter((f) => f in all).map((f) => [f, all[f]])))
    }

    return json(404, { error: { message: 'Unknown path', type: 'GraphMethodException', code: 100 } })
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startFakeMeta()
  console.log(`Fake Meta on http://localhost:${FAKE_META_PORT}`)
}
