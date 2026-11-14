// A stand-in for Facebook Login for Business and the Graph API (Instagram accounts and Facebook Pages), for local
// development and verify:flow. Meta only redirects to registered https URLs, so the real one can't be used from
// localhost. Point META_AUTH_ORIGIN and META_GRAPH_ORIGIN in .dev.vars at it. Usage: npm run fake:meta
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { fileURLToPath } from 'node:url'

export const FAKE_META_PORT = 3102

// Instagram account ids are above Number.MAX_SAFE_INTEGER and are sent unquoted here, to prove they survive.
export const FAKE_INSTAGRAM_ACCOUNTS = {
  studio: { id: '17841400123456789', username: 'dana.studio', name: 'Dana Studio', biography: 'Studio vlogs', followers_count: 12_300, follows_count: 210, media_count: 84 },
  makes: { id: '17841400123456790', username: 'dana.makes', name: 'Dana Makes', biography: '', followers_count: 950, follows_count: 33, media_count: 12 },
} as const
export const FAKE_PAGES = {
  bakery: { id: '61550000000001', name: "Dana's Bakery", username: 'danasbakery', link: 'https://www.facebook.com/danasbakery', about: 'Fresh bread daily', followers_count: 5_400, fan_count: 5_100 },
} as const
type Asset = { kind: 'instagram'; key: keyof typeof FAKE_INSTAGRAM_ACCOUNTS } | { kind: 'page'; key: keyof typeof FAKE_PAGES }

const bareIds = (json: string) => json.replace(/"id":"(\d{16,})"/g, '"id":$1')

export function startFakeMeta(port = FAKE_META_PORT): Promise<Server> {
  const codes = new Map<string, Asset[]>()
  const tokens = new Map<string, Asset[]>()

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

    const assets = tokens.get(q.get('access_token') ?? '')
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
