import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FREE_WEEKLY_MCP_LIMIT } from '#/lib/billing'
import { API_RATE_LIMIT, MAX_API_KEYS, type ApiScope } from '#/lib/api-keys'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']
vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('unused')) }))
vi.mock('#/server/carousel/browser', () => ({ screenshotPages: async (urls: string[]) => urls.map(() => new Uint8Array([0xff, 0xd8, 0xff, 0xd9])) }))

const { receiveApiRequest } = await import('./http')
const { createApiKey, endApiKeys, listApiKeys, pruneApiRows, revokeApiKey } = await import('./keys')
const { executeMcpTool, MCP_TOOLS } = await import('#/server/mcp/tools')
const { API_ROUTES } = await import('./routes')
const { MAX_KEPT_BYTES } = await import('./idempotency')

const testEnv = env as unknown as Record<string, unknown>
const ALL: ApiScope[] = ['read', 'write', 'publish', 'manage']

/** u1 owns b1 and b3; u2 owns b2; u3 is a member of b1. a1 is an Instagram account of b1 and y1 a YouTube channel of it. */
beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => undefined)
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  for (const name of Object.keys(testEnv)) delete testEnv[name]
  Object.assign(testEnv, {
    BETTER_AUTH_URL: 'http://localhost:3000',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
    BILLING_ENABLED: 'false',
    COMMENT_AUTO_REPLY_ENABLED: 'false',
    VIDEO_EDITING_ENABLED: 'false',
    ACCOUNT_SYNC: { createBatch: async () => ({ errors: [] }) },
    CAROUSEL_EXPORT: { create: async () => undefined },
    MEDIA: { get: async () => ({ body: 'jpeg' }) },
  })
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Ada', 'ada@example.com', 1), ('u2', 'Ben', 'ben@example.com', 1), ('u3', 'Cy', 'cy@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Ada Studio'), ('b2', 'u2', 'Ben Studio'), ('b3', 'u1', 'Ada Second');
    INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'u3', 'member');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'instagram', '1', 'ada.ig'), ('y1', 'youtube', '2', 'ada.yt'), ('a3', 'instagram', '3', 'second.ig');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c1', 'b1', 'a1', 'instagram', 'active', 'instagram_basic,instagram_content_publish', 'u1', 0),
      ('c2', 'b1', 'y1', 'youtube', 'active', 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload', 'u1', 0),
      ('c3', 'b3', 'a3', 'instagram', 'active', 'instagram_basic', 'u1', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, title, posted_at) VALUES
      ('p1', 'instagram', 'a1', '11', 'https://www.instagram.com/p/a/', 'video', 'Reel', NULL, 2000),
      ('py', 'youtube', 'y1', '12', 'https://www.youtube.com/watch?v=x', 'video', 'About', 'My film', 3000);
    INSERT INTO account_sync (id, social_account_id, trigger, status, started_at) VALUES ('s1', 'a1', 'refresh', 'complete', 1), ('sy', 'y1', 'refresh', 'complete', 1), ('s3', 'a3', 'refresh', 'complete', 1);
    INSERT INTO publish_post (id, brand_id, source, caption, scheduled_at, created_by_user_id, created_at) VALUES
      ('pp1', 'b1', 'upload', 'To Instagram', 4102444800000, 'u1', 5), ('ppy', 'b1', 'upload', 'To both', 4102444800000, 'u1', 6);
    INSERT INTO publish_job (id, post_id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status) VALUES
      ('j1', 'pp1', 'b1', 'a1', 'instagram', 'u1', '', '{}', 'scheduled'),
      ('j2', 'ppy', 'b1', 'a1', 'instagram', 'u1', '', '{}', 'scheduled'),
      ('j3', 'ppy', 'b1', 'y1', 'youtube', 'u1', '', '{}', 'scheduled');
  `)
})

async function keyFor(userId: string, brandId: string, scopes = ALL) {
  const made = await createApiKey({ userId }, { brandId, name: 'Test key', scopes })
  if (!made.ok) throw new Error(made.error)
  return { secret: made.secret, id: made.key.keyId }
}

type Options = { body?: unknown; headers?: Record<string, string> }
async function call(secret: string | null, method: string, path: string, { body, headers }: Options = {}) {
  const response = await receiveApiRequest(
    new Request(`http://localhost:3000/api/v1${path}`, {
      method,
      headers: { ...(secret && { authorization: `Bearer ${secret}` }), ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }),
  )
  const text = await response.text()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a JSON body of any shape
  return { status: response.status, headers: response.headers, text, json: (text.startsWith('{') ? JSON.parse(text) : null) as any }
}
const rows = (sql: string) => sqlite.prepare(sql).all() as Record<string, unknown>[]
const newCarousel = async (secret: string, headers?: Record<string, string>) => (await call(secret, 'POST', '/carousels', { body: { title: 'Mine' }, headers })).json.carousel.id as string

describe('authentication', () => {
  it('takes an API key and nothing else', async () => {
    const { secret } = await keyFor('u1', 'b1')
    expect((await call(secret, 'GET', '/brands')).status).toBe(200)
    for (const [bad, headers] of [
      [null, {}],
      [null, { cookie: `better-auth.session_token=${secret}` }],
      ['glendy_at_anything', {}],
      ['glk_live_unknown', {}],
    ] as const) {
      const refused = await call(bad, 'GET', '/brands', { headers })
      expect(refused).toMatchObject({ status: 401, json: { status: 401, code: 'unauthorized', title: 'Unauthorized', instance: '/api/v1/brands', detail: expect.any(String), type: expect.stringContaining('/docs/api') } })
      expect(refused.headers.get('content-type')).toBe('application/problem+json')
      expect(refused.headers.get('www-authenticate')).toBe('Bearer')
      expect(refused.json.requestId).toBe(refused.headers.get('x-request-id'))
    }
  })

  it('keeps only a hash of the secret, and shows a prefix', async () => {
    const { secret } = await keyFor('u1', 'b1')
    expect(secret).toMatch(/^glk_live_[\w-]{43}$/)
    expect(JSON.stringify([rows('SELECT * FROM api_key'), rows('SELECT * FROM api_key_event')])).not.toContain(secret)
    await call(secret, 'GET', '/brands')
    const { keys } = await listApiKeys({ userId: 'u1' })
    expect(keys).toEqual([expect.objectContaining({ name: 'Test key', prefix: secret.slice(0, 13), brandName: 'Ada Studio', scopes: ALL, lastUsedAt: expect.any(Date) })])
    expect((await listApiKeys({ userId: 'u3' })).keys).toEqual([])
  })

  it('stops a revoked key at once, and a member can revoke only their own', async () => {
    const { secret, id } = await keyFor('u1', 'b1')
    await revokeApiKey({ userId: 'u3' }, { keyId: id })
    await revokeApiKey({ userId: 'u2' }, { keyId: id })
    expect((await call(secret, 'GET', '/brands')).status).toBe(200)
    await revokeApiKey({ userId: 'u1' }, { keyId: id })
    await revokeApiKey({ userId: 'u1' }, { keyId: id })
    expect((await call(secret, 'GET', '/brands')).status).toBe(401)
    expect(rows('SELECT action FROM api_key_event')).toEqual([{ action: 'key_created' }, { action: 'key_revoked' }])
  })

  it.each(['owner', 'admin'])("shows an %s the keys of the brand's members, to revoke too", async (role) => {
    sqlite.exec(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'u2', '${role}')`)
    const mine = await keyFor('u2', 'b1', ['read'])
    const theirs = await keyFor('u3', 'b1', ['read'])
    // u1's other brand is none of u2's business.
    const elsewhere = await keyFor('u1', 'b3', ['read'])
    const { keys } = await listApiKeys({ userId: 'u2' })
    expect(keys.map(({ keyId, madeBy, you }) => ({ keyId, madeBy, you }))).toEqual([{ keyId: mine.id, madeBy: 'Ben', you: true }, { keyId: theirs.id, madeBy: 'Cy', you: false }])
    expect((await listApiKeys({ userId: 'u3' })).keys.map(({ keyId }) => keyId)).toEqual([theirs.id])
    for (const { id } of [theirs, elsewhere]) await revokeApiKey({ userId: 'u2' }, { keyId: id })
    expect((await call(theirs.secret, 'GET', '/brands')).status).toBe(401)
    expect((await call(elsewhere.secret, 'GET', '/brands')).status).toBe(200)
    expect(rows(`SELECT key_id, user_id FROM api_key_event WHERE action = 'key_revoked'`)).toEqual([{ key_id: theirs.id, user_id: 'u2' }])
  })

  it('ends with the membership, the verified email and a password reset', async () => {
    const [member, owner, other] = [await keyFor('u3', 'b1'), await keyFor('u1', 'b1'), await keyFor('u2', 'b2')]
    sqlite.exec(`DELETE FROM brand_member WHERE user_id = 'u3'; UPDATE user SET email_verified = 0 WHERE id = 'u2'`)
    await mockDb.batch([...endApiKeys('u1')])
    for (const { secret } of [member, owner, other]) expect((await call(secret, 'GET', '/brands')).status).toBe(401)
  })

  it('makes keys only for a brand the person is in, up to a limit', async () => {
    expect(await createApiKey({ userId: 'u3' }, { brandId: 'b2', name: 'x', scopes: ['read'] })).toEqual({ ok: false, error: 'not_found' })
    for (let i = 0; i < MAX_API_KEYS; i++) await keyFor('u1', 'b1')
    expect(await createApiKey({ userId: 'u1' }, { brandId: 'b1', name: 'x', scopes: ['read'] })).toEqual({ ok: false, error: 'too_many_keys' })
  })
})

describe('every response', () => {
  it('has a request id, the given one when it is safe, and open CORS without credentials', async () => {
    const { secret } = await keyFor('u1', 'b1')
    expect((await call(secret, 'GET', '/brands', { headers: { 'x-request-id': 'trace-1.a' } })).headers.get('x-request-id')).toBe('trace-1.a')
    expect((await call(secret, 'GET', '/brands', { headers: { 'x-request-id': 'has spaces' } })).headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
    const preflight = await call(null, 'OPTIONS', '/carousels')
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*')
    expect(preflight.headers.get('access-control-allow-headers')).toContain('Idempotency-Key')
    expect(preflight.headers.get('access-control-allow-credentials')).toBeNull()
  })

  it('counts requests against the rate limit of its key', async () => {
    const [{ secret, id }, other] = [await keyFor('u1', 'b1'), await keyFor('u1', 'b1')]
    const first = await call(secret, 'GET', '/brands')
    expect(first.headers.get('ratelimit-limit')).toBe(String(API_RATE_LIMIT))
    expect(first.headers.get('ratelimit-remaining')).toBe(String(API_RATE_LIMIT - 1))
    expect(Number(first.headers.get('ratelimit-reset'))).toBeGreaterThan(0)
    sqlite.exec(`UPDATE api_key SET window_count = ${API_RATE_LIMIT}, window_start = ${Math.floor(Date.now() / 60_000) * 60} WHERE id = '${id}'`)
    const over = await call(secret, 'GET', '/brands')
    expect(over).toMatchObject({ status: 429, json: { code: 'rate_limited' } })
    expect(over.headers.get('retry-after')).toBe(over.headers.get('ratelimit-reset'))
    expect((await call(other.secret, 'GET', '/brands')).status).toBe(200)
    sqlite.exec(`UPDATE api_key SET window_start = window_start - 60 WHERE id = '${id}'`)
    expect((await call(secret, 'GET', '/brands')).headers.get('ratelimit-remaining')).toBe(String(API_RATE_LIMIT - 1))
  })
})

describe('what a request gets wrong', () => {
  it.each([
    ['GET', '/nope', {}, 404, 'not_found'],
    ['GET', '/carousels/none', {}, 404, 'not_found'],
    ['GET', '/carousels/%E0%A4%A', {}, 404, 'not_found'],
    ['PUT', '/carousels', { body: {} }, 405, 'method_not_allowed'],
    ['POST', '/carousels', { body: '{' }, 400, 'invalid_request'],
    ['POST', '/carousels', { body: '[]' }, 400, 'invalid_request'],
    ['POST', '/carousels', { body: { brandId: 'b3' } }, 400, 'invalid_request'],
    ['POST', '/carousels', { body: { requestId: crypto.randomUUID() } }, 400, 'invalid_request'],
    ['POST', '/carousels', { body: 'x'.repeat(6 * 1024 * 1024 + 1) }, 413, 'payload_too_large'],
    ['POST', '/carousels', { body: '{}', headers: { 'content-type': 'text/plain' } }, 415, 'unsupported_media_type'],
    ['POST', '/carousels', { body: { title: 5 } }, 422, 'invalid_input'],
    ['GET', '/carousels?limit=0', {}, 400, 'invalid_request'],
    ['GET', '/carousels?limit=101', {}, 400, 'invalid_request'],
    ['GET', '/carousels?brandId=b3', {}, 400, 'invalid_request'],
    ['GET', '/post-targets', {}, 422, 'invalid_input'],
    ['GET', '/videos', {}, 403, 'feature_not_enabled'],
    ['GET', '/auto-replies', {}, 403, 'feature_not_enabled'],
  ] as [string, string, Options, number, string][])('%s %s %j', async (method, path, options, status, code) => {
    const { secret } = await keyFor('u1', 'b1')
    const refused = await call(secret, method, path, options)
    expect(refused).toMatchObject({ status, json: { status, code } })
    expect(refused.headers.get('content-type')).toBe('application/problem+json')
  })

  it('names the field, and does not echo the value', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const { json, text } = await call(secret, 'POST', '/carousels', { body: { title: { private: 'words' } } })
    expect(json.errors).toEqual([{ path: 'title', message: expect.any(String), expected: 'string' }])
    expect(text).not.toContain('words')
  })
})

describe('what a key may do', () => {
  it('needs the scope of the route', async () => {
    const { secret } = await keyFor('u1', 'b1', ['read'])
    expect((await call(secret, 'GET', '/carousels')).status).toBe(200)
    expect(await call(secret, 'POST', '/carousels', { body: {} })).toMatchObject({ status: 403, json: { code: 'insufficient_scope', requiredScope: 'write' } })
    expect((await call(secret, 'DELETE', '/posts/pp1')).json.requiredScope).toBe('publish')
    expect((await call(secret, 'GET', '/members')).json.requiredScope).toBe('manage')
  })

  it("is held to the role of its owner, as the app is, however many scopes it has", async () => {
    testEnv.BILLING_ENABLED = 'true'
    const { secret } = await keyFor('u3', 'b1')
    for (const [method, path, body] of [
      ['GET', '/billing', undefined],
      ['POST', '/billing/portal-sessions', {}],
      ['GET', '/invites', undefined],
      ['POST', '/invites', { emails: ['new@example.com'] }],
      ['PATCH', '/members/u1', { role: 'member' }],
      ['DELETE', '/members/u1', undefined],
      ['POST', '/ownership-transfers', { userId: 'u1', yourRole: 'admin' }],
    ] as const) {
      expect(await call(secret, method, path, { body }), `${method} ${path}`).toMatchObject({ status: 403, json: { code: 'forbidden' } })
    }
    sqlite.exec(`UPDATE brand_member SET role = 'admin' WHERE user_id = 'u3'`)
    for (const key of [secret, (await keyFor('u1', 'b1')).secret]) {
      expect((await call(key, 'GET', '/billing')).status).toBe(200)
      // Past the role: there is only no plan yet to open a portal for.
      expect((await call(key, 'POST', '/billing/portal-sessions', { body: {} })).json.code).toBe('no_plan')
    }
  })

  it.each(['false', 'true'])("never reaches its owner's other brand, billing %s", async (billing) => {
    testEnv.BILLING_ENABLED = billing
    const [first, second] = [await keyFor('u1', 'b1'), await keyFor('u1', 'b3')]
    const theirs = await newCarousel(second.secret)
    sqlite.exec(`
      INSERT INTO carousel_export (id, carousel_id, revision, aspect, status, zip_r2_key) SELECT 'x3', id, 1, '4:5', 'ready', 'z' FROM carousel WHERE id = '${theirs}';
      INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES ('x3', 0, 'k', 1, 1);
      INSERT INTO brand_invite (id, brand_id, email, role, token_hash, status, invited_by_user_id, expires_at) VALUES ('i3', 'b3', 'new@example.com', 'member', 'h', 'pending', 'u1', 4102444800000);`)
    const mine = await newCarousel(first.secret)
    const { doc } = rows(`SELECT doc FROM carousel WHERE id = '${mine}'`)[0]!
    expect(doc).toBeTruthy()
    for (const [method, path, body] of [
      ['GET', `/carousels/${theirs}`, undefined],
      ['PATCH', `/carousels/${theirs}`, { ops: [{ op: 'doc.setTitle', title: 'Taken' }] }],
      ['DELETE', `/carousels/${theirs}`, undefined],
      ['GET', `/carousels/${theirs}/comments`, undefined],
      ['POST', `/carousels/${mine}/frame-imports`, { sourceCarouselId: theirs, slides: [1] }],
      ['GET', '/exports/x3', undefined],
      ['GET', '/exports/x3/images/0', undefined],
      ['GET', '/exports/x3/zip', undefined],
      ['DELETE', '/invites/i3', undefined],
      ['POST', '/invites/i3/resend', {}],
    ] as const) {
      expect((await call(first.secret, method, path, { body })).status, `${method} ${path}`).toBe(404)
    }
    expect((await call(second.secret, 'GET', '/exports/x3/images/0')).text).toBe('jpeg')
    expect((await call(first.secret, 'GET', '/carousels')).json.data.map((c: { id: string }) => c.id)).toEqual([mine])
    expect((await call(first.secret, 'GET', '/brands')).json).toEqual({ data: [{ id: 'b1', name: 'Ada Studio', role: 'owner', createdAt: expect.any(String), updatedAt: expect.any(String) }], nextCursor: null, hasMore: false })
    expect((await call(first.secret, 'GET', '/post-syncs?syncIds=s1&syncIds=s3')).json.data.map((s: { syncId: string }) => s.syncId)).toEqual(['s1'])
    expect(rows(`SELECT count(*) AS n FROM carousel WHERE id = '${theirs}'`)).toEqual([{ n: 1 }])
  })

  it('does not reach it through an id inside the request either', async () => {
    const [first, second] = [await keyFor('u1', 'b1'), await keyFor('u1', 'b3')]
    const theirs = await newCarousel(second.secret)
    const styleId = (await call(first.secret, 'POST', '/styles', { body: { title: 'Mine', instructions: 'Bold' } })).json.style.id as string
    const added = await call(first.secret, 'PATCH', `/styles/${styleId}`, { body: { addCarousels: [{ carouselId: theirs, slides: [99] }] } })
    expect(added.json.failed).toMatchObject([{ error: 'not_found' }])
    // Over MCP the same person works in both brands, and learns more.
    const both = await executeMcpTool({ userId: 'u1', via: 'mcp', runId: 'g', grantId: 'g' }, 'update_style', { styleId, addCarousels: [{ carouselId: theirs, slides: [99] }] })
    expect(both).toMatchObject({ result: { failed: [{ error: 'bad_slides' }] } })
  })

  it('reads the transcript of a video that both brands converted', async () => {
    sqlite.exec(`
      INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source) VALUES ('v1', 'p1', 'video', 0, 'k', 'video/mp4', 1, 'apify');
      INSERT INTO video_conversion (id, brand_id, post_id, status, created_by_user_id) VALUES ('vc3', 'b3', 'p1', 'ready', 'u1'), ('vc1', 'b1', 'p1', 'ready', 'u1');`)
    for (const brandId of ['b1', 'b3']) expect((await call((await keyFor('u1', brandId)).secret, 'GET', '/source-videos/v1/transcript')).status, brandId).toBe(200)
  })

  it('answers for each id of a batch, and says the same of one in the other brand as of none', async () => {
    const { secret } = await keyFor('u1', 'b1')
    sqlite.exec(`INSERT INTO brand_asset (id, brand_id, kind, origin, status, r2_key, content_type, size_bytes, file_name, uploaded_by_user_id) VALUES ('as_1', 'b1', 'photo', 'upload', 'ready', 'k1', 'image/png', 1, 'a.png', 'u1'), ('as_3', 'b3', 'photo', 'upload', 'ready', 'k3', 'image/png', 1, 'c.png', 'u1');`)
    const [other, none] = [await call(secret, 'GET', '/photos?photoIds=as_1&photoIds=as_3'), await call(secret, 'GET', '/photos?photoIds=as_1&photoIds=as_0')]
    expect(other.json.photos[1]).toMatchObject({ photoId: 'as_3', error: 'not_found' })
    expect(JSON.stringify([other.status, other.json.photos]).replaceAll('as_3', 'as_0')).toBe(JSON.stringify([none.status, none.json.photos]))
    testEnv.ASSET_INDEX = { deleteByIds: async () => undefined }
    testEnv.MEDIA = { get: async () => null, delete: async () => undefined, list: async () => ({ objects: [], truncated: false }) }
    // A deletion sent again finds nothing left to delete.
    for (const deleted of [['as_1'], []]) expect(await call(secret, 'POST', '/upload-deletions', { body: { uploadIds: ['as_1'] } })).toMatchObject({ status: 200, json: { deleted } })
    expect((await call(secret, 'POST', '/upload-deletions', { body: { uploadIds: ['as_3'] } })).json.missing).toEqual(['as_3'])
    expect(rows('SELECT id FROM brand_asset')).toEqual([{ id: 'as_3' }])
  })

  it('takes an encoded slash as part of an id, not of the path', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const id = await newCarousel(secret)
    expect((await call(secret, 'GET', `/carousels/${id}/comments`)).status).toBe(200)
    for (const path of [`/carousels/${id}%2Fcomments`, '/exports/x%2Fzip', '/carousels/%E0%A4%A']) expect((await call(secret, 'GET', path)).status, path).toBe(404)
  })

  it('renames its own brand and no other', async () => {
    const { secret } = await keyFor('u1', 'b1')
    expect((await call(secret, 'PATCH', '/brands/b3', { body: { name: 'Taken' } })).status).toBe(404)
    expect(await call(secret, 'PATCH', '/brands/b1', { body: { name: 'Ada & Co' } })).toMatchObject({ status: 200, json: { name: 'Ada & Co' } })
    expect((await call((await keyFor('u3', 'b1')).secret, 'PATCH', '/brands/b1', { body: { name: 'Taken' } })).status).toBe(403)
    expect(rows('SELECT name FROM brand ORDER BY id')).toEqual([{ name: 'Ada & Co' }, { name: 'Ben Studio' }, { name: 'Ada Second' }])
  })

  it("opens only the brand's own Stripe customer, since its owner's old one can hold other brands' billing", async () => {
    testEnv.BILLING_ENABLED = 'true'
    sqlite.exec(`
      INSERT INTO billing_customer (user_id, stripe_customer_id) VALUES ('u1', 'cus_old');
      INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, stripe_synced_at) VALUES ('sub1', 'b1', 'u1', 'cus_old', 'active', 1);`)
    const { secret } = await keyFor('u1', 'b1')
    expect(await call(secret, 'POST', '/billing/portal-sessions', { body: {} })).toMatchObject({ status: 403, json: { code: 'payer_only' } })
  })

  it("shows the wallet's balance only with the manage scope", async () => {
    testEnv.BILLING_ENABLED = 'true'
    const { secret } = await keyFor('u1', 'b1')
    const refused = await call(secret, 'POST', '/image-generations', { body: { prompt: 'A bean', model: 'openai/gpt-image-2.6-flare' } })
    expect(refused).toMatchObject({ status: 402, json: { code: 'insufficient_balance' } })
    expect(refused.text).not.toContain('balanceUsd')
  })

  it("reaches the video projects of its brand, and what it writes there waits for the team", async () => {
    testEnv.VIDEO_EDITING_ENABLED = 'true'
    sqlite.exec(`
      INSERT INTO video (id, brand_id, slug, title) VALUES ('w1', 'b1', 'one', 'One'), ('w3', 'b3', 'three', 'Three');
      INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, duration_ms, status, object_key) VALUES ('d1', 'w1', 'a.mp4', 'video/mp4', 1, 9000, 'ready', 'k');
      INSERT INTO video_comment (id, draft_id, author_user_id, body, team_only, unsent) VALUES ('q1', 'd1', 'u1', 'Why?', 0, 0);`)
    const { secret } = await keyFor('u1', 'b1')
    for (const path of ['sharing', 'notifications', 'comments', 'drafts']) {
      expect((await call(secret, 'GET', `/videos/w1/${path}`)).status, path).toBe(200)
      expect((await call(secret, 'GET', `/videos/w3/${path}`)).status, path).toBe(404)
    }
    expect((await call(secret, 'PUT', '/videos/w1/notifications/video_guest_comment', { body: { enabled: false } })).json.emails).toContainEqual({ type: 'video_guest_comment', enabled: false })
    expect((await call(secret, 'PUT', '/videos/w3/notifications/video_guest_comment', { body: { enabled: false } })).status).toBe(404)
    expect((await call(secret, 'POST', '/video-comments/q1/replies', { body: { body: 'Because', forGuests: true } })).status).toBe(201)
    expect((await call(secret, 'POST', '/video-comments/q1/replies', { body: { body: 'For us' } })).status).toBe(201)
    expect(rows(`SELECT body, team_only, unsent, agent FROM video_comment WHERE id <> 'q1' ORDER BY body`)).toEqual([
      { body: 'Because', team_only: 1, unsent: 1, agent: 'Test key' },
      { body: 'For us', team_only: 1, unsent: 0, agent: 'Test key' },
    ])
  })
})

describe('YouTube', () => {
  const agent = { userId: 'u1', via: 'mcp', runId: 'g1', grantId: 'g1' } as const

  it('is in no list, though the same operation shows it to the app', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const carousel = await newCarousel(secret)
    const lists = ['/source-posts', '/post-syncs?syncIds=s1&syncIds=sy', `/post-targets?carouselId=${carousel}`, '/posts', '/conversions', '/carousels', '/brands']
    for (const path of lists) {
      const { status, text } = await call(secret, 'GET', path)
      expect(status, path).toBe(200)
      expect(text, path).not.toMatch(/youtube|ada\.yt|"y1"|"py"|"ppy"|"sy"|My film/i)
    }
    expect((await call(secret, 'GET', '/source-posts')).json.data).toHaveLength(1)
    expect((await call(secret, 'GET', '/posts')).json.data).toHaveLength(1)
    expect((await call(secret, 'GET', '/post-syncs?syncIds=sy')).json.data).toEqual([])
    expect(JSON.stringify(await executeMcpTool(agent, 'list_posts', { brandId: 'b1' }))).toContain('ppy')
  })

  it('can be neither read nor acted on by id', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const carousel = await newCarousel(secret)
    for (const [method, path, body] of [
      ['POST', '/conversions', { postId: 'py' }],
      ['POST', '/post-syncs', { accountId: 'y1' }],
      ['PATCH', '/posts/ppy', { scheduledAt: '2027-06-01T10:00:00Z' }],
      ['PATCH', '/posts/ppy', { scheduledAt: '2020-06-01T10:00:00Z' }],
      ['DELETE', '/posts/ppy', undefined],
    ] as const) {
      const refused = await call(secret, method, path, { body })
      const missing = await call(secret, method, path.replace('ppy', 'none'), { body: body && JSON.parse(JSON.stringify(body).replace('"py"', '"none"').replace('"y1"', '"none"')) })
      expect(refused.status, path).toBe(404)
      // The same answer as for what doesn't exist.
      expect({ ...refused.json, requestId: '', instance: '' }).toEqual({ ...missing.json, requestId: '', instance: '' })
    }
    const posted = await call(secret, 'POST', '/posts', { body: { carouselId: carousel, caption: 'Hi', targets: [{ accountId: 'y1' }] } })
    expect(posted.json).toMatchObject({ status: 422, code: 'no_target_accepted', posts: [{ accountId: 'y1', ok: false, error: 'not_found' }] })
    expect(rows(`SELECT id, scheduled_at FROM publish_post WHERE id = 'ppy'`)).toEqual([{ id: 'ppy', scheduled_at: 4102444800000 }])
  })

  it('stops an answer that still holds some', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const entry = MCP_TOOLS.find((tool) => tool.tool.name === 'list_styles')!
    const run = vi.spyOn(entry.tool, 'run').mockResolvedValue({ ok: true, styles: [{ platform: 'youtube', secret: 'leak' }] })
    const refused = await call(secret, 'GET', '/styles')
    run.mockRestore()
    expect(refused).toMatchObject({ status: 500, json: { code: 'internal_error' } })
    expect(refused.text).not.toMatch(/leak|youtube/)
  })
})

describe('Idempotency-Key', () => {
  const key = (value: string) => ({ 'idempotency-key': value })

  it('answers a retry the same, and makes one carousel', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const first = await call(secret, 'POST', '/carousels', { body: { title: 'Once' }, headers: key('k1') })
    const again = await call(secret, 'POST', '/carousels', { body: { title: 'Once' }, headers: key('k1') })
    expect(first.status).toBe(201)
    expect(first.headers.get('idempotency-replayed')).toBeNull()
    expect(again.status).toBe(201)
    expect(again.headers.get('idempotency-replayed')).toBe('true')
    expect(again.text).toBe(first.text)
    expect(rows('SELECT count(*) AS n FROM carousel')).toEqual([{ n: 1 }])
    expect(rows('SELECT key_hash FROM api_idempotency')[0]!.key_hash).not.toContain('k1')
    await call(secret, 'POST', '/carousels', { body: { title: 'Once' } })
    expect(rows('SELECT count(*) AS n FROM carousel')).toEqual([{ n: 2 }])
  })

  it('refuses the key with another request, but not to another API key', async () => {
    const [mine, other] = [await keyFor('u1', 'b1'), await keyFor('u1', 'b1')]
    await newCarousel(mine.secret, key('k1'))
    expect(await call(mine.secret, 'POST', '/carousels', { body: { title: 'Other' }, headers: key('k1') })).toMatchObject({ status: 422, json: { code: 'idempotency_key_reused' } })
    expect((await call(other.secret, 'POST', '/carousels', { body: { title: 'Other' }, headers: key('k1') })).status).toBe(201)
  })

  it('runs one of several requests at once', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const all = await Promise.all(Array.from({ length: 5 }, () => call(secret, 'POST', '/carousels', { body: {}, headers: key('k1') })))
    expect(all.filter((r) => r.status === 409).every((r) => r.json.code === 'idempotency_key_in_use')).toBe(true)
    expect(all.some((r) => r.status === 201)).toBe(true)
    expect(rows('SELECT count(*) AS n FROM carousel')).toEqual([{ n: 1 }])
  })

  it('frees the key after a refusal, and lets work that died run again only when it can happen once', async () => {
    const { secret, id } = await keyFor('u1', 'b1')
    expect((await call(secret, 'POST', '/carousels', { body: { title: 5 }, headers: key('k1') })).status).toBe(422)
    expect((await call(secret, 'POST', '/carousels', { body: { title: 'Five' }, headers: key('k1') })).status).toBe(201)
    const die = () => sqlite.exec(`UPDATE api_idempotency SET status = NULL, body = NULL, created_at = ${Date.now() - 600_000} WHERE api_key_id = '${id}'`)
    die()
    expect((await call(secret, 'POST', '/carousels', { body: { title: 'Five' }, headers: key('k1') })).status).toBe(201)
    expect(rows('SELECT count(*) AS n FROM carousel')).toEqual([{ n: 1 }])
    const sync = () => call(secret, 'POST', '/post-syncs', { body: {}, headers: key('k2') })
    expect((await sync()).status).toBe(202)
    die()
    expect((await sync()).status).toBe(409)
  })

  it('keeps the refusal of an undo that moved past a change, so a retry does not undo another', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const id = await newCarousel(secret)
    await call(secret, 'PATCH', `/carousels/${id}`, { body: { ops: [{ op: 'doc.setTitle', title: 'Second' }] } })
    const { revision } = rows(`SELECT revision FROM carousel`)[0] as { revision: number }
    sqlite.exec(`
      INSERT INTO carousel_revision (carousel_id, revision, batch_id, actor_via, actor_user_id, ops, inverse) VALUES ('${id}', ${revision + 1}, 'b', 'web', 'u1', '[{"op":"slide.remove","slideId":"sl_gone"}]', '[{"op":"slide.remove","slideId":"sl_gone"}]');
      UPDATE carousel SET revision = ${revision + 1};`)
    const undo = () => call(secret, 'POST', `/carousels/${id}/undo`, { body: {}, headers: key('k1') })
    expect(await undo()).toMatchObject({ status: 409, json: { code: 'conflict' } })
    const again = await undo()
    expect(again).toMatchObject({ status: 409, json: { code: 'conflict' } })
    expect(again.headers.get('idempotency-replayed')).toBe('true')
    expect(rows('SELECT title FROM carousel')).toEqual([{ title: 'Second' }])
  })

  it('never does a request again because its answer was too long to keep', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const run = vi.spyOn(MCP_TOOLS.find((tool) => tool.tool.name === 'sync_posts')!.tool, 'run').mockResolvedValue({ ok: true, words: 'é'.repeat(MAX_KEPT_BYTES / 2) })
    const sync = () => call(secret, 'POST', '/post-syncs', { body: {}, headers: key('k1') })
    const first = await sync()
    const again = await sync()
    const runs = run.mock.calls.length
    run.mockRestore()
    expect(first.status).toBe(202)
    expect(again).toMatchObject({ status: 409, json: { code: 'answer_too_large' } })
    expect(runs).toBe(1)
  })

  it.each([['uncertain', 502], ['old_reply_left', 409]])('posts no second public reply after %s', async (error, status) => {
    testEnv.COMMENT_AUTO_REPLY_ENABLED = 'true'
    sqlite.exec(`INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, status, created_by_user_id) VALUES ('r1', 'b1', 'c1', 'all_posts', 'any_comment', 'active', 'u1')`)
    sqlite.exec(`INSERT INTO reply_event (id, brand_id, connection_id, rule_id, comment_id, media_id, commenter_id, comment_text, received_at, reply_state) VALUES ('e1', 'b1', 'c1', 'r1', 'k', 'm', 'x', 'Hi', 1, 'sent')`)
    const { secret } = await keyFor('u1', 'b1')
    const run = vi.spyOn(MCP_TOOLS.find((tool) => tool.tool.name === 'update_public_reply')!.tool, 'run').mockResolvedValue({ ok: false, error })
    const reply = () => call(secret, 'POST', '/reply-events/e1/public-reply', { body: { text: 'Thanks' }, headers: key('k1') })
    const answers = [await reply(), await reply()]
    const runs = run.mock.calls.length
    run.mockRestore()
    expect(answers).toMatchObject([{ status, json: { code: error } }, { status, json: { code: error } }])
    expect(runs).toBe(1)
  })

  it('answers with what was done even when that cannot be kept', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const run = vi.spyOn(MCP_TOOLS.find((tool) => tool.tool.name === 'sync_posts')!.tool, 'run').mockImplementation(async () => {
      sqlite.exec('DROP TABLE api_idempotency')
      return { ok: true }
    })
    const done = await call(secret, 'POST', '/post-syncs', { body: {}, headers: key('k1') })
    run.mockRestore()
    expect(done.status).toBe(202)
  })

  it('keeps no link to a billing session', async () => {
    testEnv.BILLING_ENABLED = 'true'
    const { secret } = await keyFor('u1', 'b1')
    const run = vi.spyOn(MCP_TOOLS.find((tool) => tool.tool.name === 'create_billing_portal_link')!.tool, 'run').mockResolvedValue({ ok: true, portalUrl: 'https://billing.example/session' })
    const open = () => call(secret, 'POST', '/billing/portal-sessions', { body: {}, headers: key('k1') })
    expect((await open()).status).toBe(201)
    run.mockRestore()
    sqlite.exec(`UPDATE brand_member SET role = 'owner' WHERE user_id = 'u3'; UPDATE brand_member SET role = 'member' WHERE user_id = 'u1' AND brand_id = 'b1';`)
    expect((await open()).status).toBe(403)
    expect(rows('SELECT count(*) AS n FROM api_idempotency')).toEqual([{ n: 0 }])
  })

  it('forgets after a day', async () => {
    const { secret } = await keyFor('u1', 'b1')
    await call(secret, 'POST', '/post-syncs', { body: {}, headers: key('k1') })
    await pruneApiRows()
    expect(rows('SELECT count(*) AS n FROM api_idempotency')).toEqual([{ n: 1 }])
    await pruneApiRows(Date.now() + 86_400_001)
    expect(rows('SELECT count(*) AS n FROM api_idempotency')).toEqual([{ n: 0 }])
  })
})

describe('lists', () => {
  it('gives pages that follow each other, with a cursor of the tool or without', async () => {
    const { secret } = await keyFor('u1', 'b1')
    for (let i = 0; i < 3; i++) await call(secret, 'POST', '/styles', { body: { title: `Style ${i}` } })
    for (let i = 0; i < 3; i++) await newCarousel(secret)
    for (const path of ['/styles', '/carousels']) {
      const all = (await call(secret, 'GET', path)).json.data as { id: string }[]
      const first = (await call(secret, 'GET', `${path}?limit=2`)).json
      expect(first).toMatchObject({ hasMore: true, nextCursor: expect.any(String) })
      const second = (await call(secret, 'GET', `${path}?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`)).json
      expect([...first.data, ...second.data].map((x: { id: string }) => x.id), path).toEqual(all.map((x) => x.id))
      expect(second).toMatchObject({ hasMore: false, nextCursor: null })
    }
    expect((await call(secret, 'GET', '/styles?cursor=nope')).json).toMatchObject({ status: 400, errors: [{ path: 'cursor' }] })
    expect((await call(secret, 'GET', '/carousels?cursor=nope')).json).toMatchObject({ status: 422, errors: [{ path: 'cursor' }] })
  })
})

describe('every route', () => {
  beforeEach(() => Object.assign(testEnv, { BILLING_ENABLED: 'true', VIDEO_EDITING_ENABLED: 'true', COMMENT_AUTO_REPLY_ENABLED: 'true' }))

  it('that lists something answers a page of it', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const carousel = await newCarousel(secret)
    const { json } = await call(secret, 'POST', '/videos', { body: { title: 'Cut' } })
    const query: Record<string, string> = { '/post-syncs': '?syncIds=s1', '/post-targets': `?carouselId=${carousel}`, '/auto-replies/posts': '?connectionId=c1' }
    for (const { path } of API_ROUTES.filter((route) => route.list)) {
      const page = await call(secret, 'GET', path.replace('{carouselId}', carousel).replace('{videoId}', json.video.id) + (query[path] ?? ''))
      expect(page, path).toMatchObject({ status: 200, json: { data: expect.any(Array), hasMore: false, nextCursor: null } })
    }
  })

  it('refuses an id that the brand does not have', async () => {
    const { secret } = await keyFor('u1', 'b1')
    for (const { method, path } of API_ROUTES.filter((route) => route.path.includes('{'))) {
      const { status } = await call(secret, method, path.replace('{type}', 'asset').replaceAll(/\{\w+\}/g, 'none'), { body: method === 'GET' || method === 'DELETE' ? undefined : {} })
      expect([404, 422, 400], `${method} ${path}`).toContain(status)
    }
  })

  it('points to what it made', async () => {
    const { secret } = await keyFor('u1', 'b1')
    for (const { path, tool } of API_ROUTES.filter((route) => route.location && route.status === 201)) {
      const made = await call(secret, 'POST', path, { body: { title: 'New' } })
      expect(made.status, tool).toBe(201)
      const { status } = await call(secret, 'GET', made.headers.get('location')!.replace('/api/v1', ''))
      expect(status, tool).toBe(200)
    }
  })
})

describe('the meter', () => {
  const used = () => rows('SELECT coalesce(sum(call_count), 0) AS n FROM agent_call_free_weekly_usage')[0]!.n

  it('counts a request as an MCP call, but not a refusal, a replay or the team and billing routes', async () => {
    testEnv.BILLING_ENABLED = 'true'
    const { secret } = await keyFor('u1', 'b1')
    const headers = { 'idempotency-key': 'k1' }
    await newCarousel(secret, headers)
    expect(used()).toBe(1)
    await newCarousel(secret, headers)
    await call(secret, 'GET', '/carousels/none')
    await call(secret, 'POST', '/carousels', { body: { title: 5 } })
    await call(secret, 'GET', '/members')
    await call(secret, 'GET', '/billing')
    expect(used()).toBe(1)
    await executeMcpTool({ userId: 'u1', via: 'mcp', runId: 'g', grantId: 'g' }, 'list_styles', {})
    expect(used()).toBe(2)
  })

  it('says when the allowance is used up, and when it is back', async () => {
    testEnv.BILLING_ENABLED = 'true'
    const { secret } = await keyFor('u1', 'b1')
    await call(secret, 'GET', '/styles')
    sqlite.exec(`UPDATE agent_call_free_weekly_usage SET call_count = ${FREE_WEEKLY_MCP_LIMIT}`)
    const over = await call(secret, 'GET', '/styles')
    expect(over).toMatchObject({ status: 429, json: { code: 'weekly_free_limit_reached', limit: FREE_WEEKLY_MCP_LIMIT, resetsAt: expect.any(String) } })
    expect(Number(over.headers.get('retry-after'))).toBeGreaterThan(0)
    // The brand's plan runs out until its next period.
    const end = Date.now() + 3_600_000
    sqlite.exec(`
      INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, stripe_synced_at, current_period_start, current_period_end) VALUES ('sub1', 'b1', 'u1', 'cus', 'active', 1, 1000, ${end});
      INSERT INTO agent_call_period_usage (brand_id, period_start_ms, call_count) VALUES ('b1', 1000, 100000000);`)
    const plan = await call(secret, 'GET', '/styles')
    expect(plan).toMatchObject({ status: 429, json: { code: 'monthly_limit_reached', resetsAt: new Date(end).toISOString() } })
    expect(Number(plan.headers.get('retry-after'))).toBeGreaterThan(3500)
  })
})

describe('the audit trail', () => {
  it('records each request that could change something, refused ones too', async () => {
    const { secret, id } = await keyFor('u1', 'b1', ['read', 'write'])
    await call(secret, 'GET', '/carousels')
    await call(secret, 'POST', '/carousels', { body: {}, headers: { 'x-request-id': 'r1' } })
    await call(secret, 'DELETE', '/posts/pp1', { headers: { 'x-request-id': 'r2' } })
    expect(rows('SELECT key_id, user_id, brand_id, action, status, request_id FROM api_key_event ORDER BY id').slice(1)).toEqual([
      { key_id: id, user_id: 'u1', brand_id: 'b1', action: 'create_carousel', status: 201, request_id: 'r1' },
      { key_id: id, user_id: 'u1', brand_id: 'b1', action: 'cancel_scheduled_post', status: 403, request_id: 'r2' },
    ])
  })
})

describe('results', () => {
  it('shows a carousel, and an export with links the key opens', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const carousel = await newCarousel(secret)
    const read = await call(secret, 'GET', `/carousels/${carousel}`)
    expect(read.json).toMatchObject({ status: 'draft', slides: expect.any(Array) })
    expect(read.json.ok).toBeUndefined()
    sqlite.exec(`
      INSERT INTO carousel_export (id, carousel_id, revision, aspect, status, zip_r2_key) VALUES ('x1', '${carousel}', 1, '4:5', 'ready', 'z');
      INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES ('x1', 0, 'k', 1, 1);`)
    const { json } = await call(secret, 'GET', '/exports/x1')
    expect(json.export.images[0].url).toBe('http://localhost:3000/api/v1/exports/x1/images/0')
    expect(json.export.zipUrl).toBe('http://localhost:3000/api/v1/exports/x1/zip')
    expect((await call(secret, 'GET', '/exports/x1/images/0')).text).toBe('jpeg')
    expect((await call(null, 'GET', '/exports/x1/images/0')).status).toBe(401)
    testEnv.MEDIA = { get: async () => null }
    expect(await call(secret, 'GET', '/exports/x1/images/0')).toMatchObject({ status: 404, json: { code: 'not_found' } })
  })

  it('leaves the words of people as they wrote them', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const title = 'https://example.org/api/exports/report'
    expect((await call(secret, 'POST', '/carousels', { body: { title } })).text).toContain(title)
  })

  it('gives a generated picture a URL that needs no session', async () => {
    testEnv.BILLING_ENABLED = 'true'
    sqlite.exec(`INSERT INTO image_generation (id, user_id, brand_id, prompt, settings, reference_asset_ids, asset_id, status, hold_micros, cost_micros, created_at) VALUES ('g1', 'u1', 'b1', 'x', '{"model":"openai/gpt-image-2.6-flare"}', '[]', 'as_1', 'ready', 1, 1, 1)`)
    const { json } = await call((await keyFor('u1', 'b1')).secret, 'GET', '/image-generations/g1')
    expect(json.url, JSON.stringify(json)).toMatch(/\/assets\/as_1\/file\?expires=\d+&sig=[\w-]+$/)
  })

  it('gives pictures as base64 beside the JSON', async () => {
    const { secret } = await keyFor('u1', 'b1')
    const carousel = await newCarousel(secret)
    const { slides } = (await call(secret, 'GET', `/carousels/${carousel}`)).json
    const { json } = await call(secret, 'POST', `/carousels/${carousel}/frame-previews`, { body: { frames: [{ frameId: slides[0].id }] } })
    expect(json.images).toEqual([{ mimeType: 'image/jpeg', data: '/9j/2Q==' }])
  })
})
