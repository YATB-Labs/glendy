// A stand-in for Facebook Login for Business and the Graph API (Instagram accounts and Facebook Pages), for local
// development and verify:flow. Meta only redirects to registered https URLs, so the real one can't be used from
// localhost. Point META_AUTH_ORIGIN and META_GRAPH_ORIGIN in .dev.vars at it. Usage: npm run fake:meta
import { createServer, type IncomingMessage, type Server } from 'node:http'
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

const bareIds = (json: string) => json.replace(/"id":"(\d{16,})"/g, '"id":$1')

export function startFakeMeta(port = FAKE_META_PORT): Promise<Server> {
  const codes = new Map<string, Asset[]>()
  const tokens = new Map<string, Asset[]>()
  const revoked: Asset[][] = []

  const json = (status: number, body: unknown) => ({ status, type: 'application/json', body: bareIds(JSON.stringify(body)) })
  const graphError = () => json(400, { error: { message: 'Invalid OAuth access token', type: 'OAuthException', code: 190, fbtrace_id: 'fake' } })

  async function handle(req: IncomingMessage) {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`)
    const q = url.searchParams
    const path = url.pathname.replace(/^\/v\d+\.\d+/, '')

    if (req.method === 'GET' && path === '/dialog/oauth') {
      const hidden = ['redirect_uri', 'state']
        .map((k) => `<input type="hidden" name="${k}" value="${escape(q.get(k) ?? '')}">`)
        .join('')
      // The Pages configuration offers Pages; any other configuration offers Instagram accounts.
      const pages = q.get('config_id') === 'fake-pages-config'
      const choices = pages
        ? Object.entries(FAKE_PAGES).map(([k, p]) => `<label><input type="checkbox" name="page" value="${k}" checked> ${escape(p.name)}</label>`)
        : Object.entries(FAKE_INSTAGRAM_ACCOUNTS).map(([k, a]) => `<label><input type="checkbox" name="instagram" value="${k}"> @${a.username}</label>`)
      return {
        status: 200,
        type: 'text/html',
        body: `<!doctype html><title>Fake Meta</title><h1>Fake Meta</h1><p>client_id: ${escape(q.get('client_id') ?? '')} config_id: ${escape(q.get('config_id') ?? '')}</p>
<form action="/__fake/decide">${hidden}${choices.join('<br>')}<br><button name="continue" value="1">Continue</button> <button name="cancel" value="1">Cancel</button></form>`,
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
      codes.set(code, [
        ...q.getAll('instagram').map((key) => ({ kind: 'instagram', key }) as Asset),
        ...q.getAll('page').map((key) => ({ kind: 'page', key }) as Asset),
      ])
      back.searchParams.set('code', code)
      return { status: 302, location: back.toString() }
    }

    if (req.method === 'GET' && path === '/oauth/access_token') {
      const assets = codes.get(q.get('code') ?? '')
      if (!assets || !q.get('client_id') || !q.get('client_secret') || !q.get('redirect_uri')) {
        return json(400, { error: { message: 'Invalid verification code format.', type: 'OAuthException', code: 100, fbtrace_id: 'fake' } })
      }
      codes.delete(q.get('code') ?? '')
      const token = `EAAfake.${crypto.randomUUID()}`
      tokens.set(token, assets)
      return json(200, { access_token: token, token_type: 'bearer' })
    }

    if (req.method === 'GET' && path === '/oauth/revoke') {
      const assets = tokens.get(q.get('revoke_token') ?? '')
      if (!assets || !q.get('client_id') || !q.get('client_secret') || q.get('access_token') !== q.get('revoke_token')) return graphError()
      tokens.delete(q.get('revoke_token') ?? '')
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
