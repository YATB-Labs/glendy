import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { FREE_WEEKLY_MCP_LIMIT } from '#/lib/billing'
import { GETTING_STARTED, GUIDE, GUIDE_URI, IMAGE_SKILL, IMAGE_SKILL_URI, ONBOARDING_PROMPT } from '#/lib/agent-guide'
import { commentsPrompt } from '#/lib/agent-handoff'
import { defaultTextLayer, Op } from '#/lib/carousel-doc'
import { SLIDE_LAYOUTS } from '#/lib/slide-layouts'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
const getServerPostHog = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({ ...(await original<typeof import('#/server/posthog')>()), getServerPostHog }))
vi.mock('#/server/carousel/processor', () => ({
  processorFetch: () => Promise.reject(new Error('the container is not used here')),
}))
vi.mock('#/server/carousel/browser', () => ({
  screenshotPages: async (urls: string[]) => urls.map(() => new Uint8Array([0xff, 0xd8, 0xff, 0xd9])),
}))

const { approveAuthorization, authenticateOAuthToken, exchangeOAuthToken, registerOAuthClient } = await import('./oauth')
const { handleMcpMessage, handleMcpPayload, LATEST_PROTOCOL_VERSION } = await import('./protocol')
const { CAROUSEL_TOOL_META, executeMcpTool, MCP_ONLY_TOOLS, MCP_TOOLS, listMcpTools } = await import('./tools')
const { receiveMcpRequest, receiveUnsupportedMcpMethod } = await import('./http')
const { CHAT_TOOLS, FILLED, READS_ANY_CAROUSEL } = await import('#/server/carousel/ask-agent')
const { TOOLS: CAROUSEL_TOOLS, toolInputSchema } = await import('#/server/carousel/tools')
const { addSlideComment } = await import('#/server/carousel/comments')
const { PageArgs } = await import('#/server/paging')
const { createStyle } = await import('#/server/styles/styles')

async function issueGrant(userId: string) {
  const reg = await registerOAuthClient({ client_name: 'Test Agent', redirect_uris: ['http://127.0.0.1:9999/cb'] })
  if (!reg.ok) throw new Error('register failed')
  const verifier = 'protocol_test_pkce_verifier_secret_value_1234567890'
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const challenge = Buffer.from(digest).toString('base64url')
  const approved = await approveAuthorization(
    { userId },
    {
      response_type: 'code',
      client_id: reg.client.client_id,
      redirect_uri: 'http://127.0.0.1:9999/cb',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: 'http://localhost:3000/api/mcp',
    },
  )
  if (!approved.ok) throw new Error('approve failed')
  const code = new URL(approved.redirectTo).searchParams.get('code')!
  const exchanged = await exchangeOAuthToken({
    grant_type: 'authorization_code',
    code,
    client_id: reg.client.client_id,
    redirect_uri: 'http://127.0.0.1:9999/cb',
    code_verifier: verifier,
    resource: 'http://localhost:3000/api/mcp',
  })
  if (!exchanged.ok) throw new Error('exchange failed')
  const actor = await authenticateOAuthToken(exchanged.tokens.access_token)
  if (!actor) throw new Error('auth failed')
  return { actor, accessToken: exchanged.tokens.access_token }
}

const bucket = new Map<string, { bytes: Uint8Array; contentType?: string }>()
const startedAnalysis: { id: string; params: unknown }[] = []

beforeEach(() => {
  bucket.clear()
  startedAnalysis.length = 0
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BETTER_AUTH_URL = 'http://localhost:3000'
  testEnv.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64')
  testEnv.BILLING_ENABLED = 'false'
  testEnv.GLENDY_AGENT_ENABLED = 'false'
  testEnv.COMMENT_AUTO_REPLY_ENABLED = 'false'
  testEnv.VIDEO_EDITING_ENABLED = 'false'
  getServerPostHog.mockReset()
  testEnv.MCP_LIMITER = undefined
  testEnv.AUTH_LIMITER = undefined
  testEnv.ASSET_ANALYZE = {
    create: async (instance: { id: string; params: unknown }) => void startedAnalysis.push(instance),
  }
  testEnv.ASSET_INDEX = { deleteByIds: async () => undefined }
  testEnv.MEDIA = {
    put: async (key: string, bytes: Uint8Array | ArrayBuffer, options?: { httpMetadata?: { contentType?: string } }) =>
      void bucket.set(key, {
        bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
        contentType: options?.httpMetadata?.contentType,
      }),
    get: async (key: string) => {
      const found = bucket.get(key)
      if (!found) return null
      return {
        arrayBuffer: async () => found.bytes.slice().buffer,
      }
    },
    delete: async (keys: string | string[]) => [keys].flat().forEach((key) => bucket.delete(key)),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...bucket.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })), truncated: false }),
  }
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Ada', 'ada@example.com', 1),
      ('u2', 'Ben', 'ben@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES
      ('b1', 'u1', 'Ada Studio'),
      ('b2', 'u2', 'Ben Studio');
  `)
})

/** Alpha of each corner pixel of an 8-bit RGBA PNG, decoded with zlib (top-left, top-right, bottom-left, bottom-right). */
function cornerAlphas(png: Buffer) {
  const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)]
  expect([png[24], png[25]], 'an 8-bit RGBA PNG').toEqual([8, 6])
  const idat: Buffer[] = []
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('ascii', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)))
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * 4
  const px = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[y * stride + x - 4] : 0
      const b = y > 0 ? px[(y - 1) * stride + x] : 0
      const c = x >= 4 && y > 0 ? px[(y - 1) * stride + x - 4] : 0
      const p = a + b - c
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c
      const predict = [0, a, b, (a + b) >> 1, paeth][filter]
      px[y * stride + x] = raw[y * (stride + 1) + 1 + x] + predict
    }
  }
  const alpha = (x: number, y: number) => px[y * stride + x * 4 + 3]
  return [alpha(0, 0), alpha(width - 1, 0), alpha(0, height - 1), alpha(width - 1, height - 1)]
}

describe('MCP server icons', () => {
  it('advertises transparent PNG icons in serverInfo, and the touch icon clients scrape is transparent too', async () => {
    const init = await handleMcpMessage({ userId: 'u1', via: 'mcp', runId: 'run', grantId: 'grant' }, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    const icons = (init as { result: { serverInfo: { icons: Array<{ src: string; mimeType: string; sizes: string[] }> } } }).result.serverInfo.icons
    expect(icons.map((i) => [new URL(i.src).pathname, i.mimeType, i.sizes])).toEqual([
      ['/favicon-32.png', 'image/png', ['32x32']],
      ['/favicon-64.png', 'image/png', ['64x64']],
      ['/android-chrome-192x192.png', 'image/png', ['192x192']],
      ['/android-chrome-512x512.png', 'image/png', ['512x512']],
    ])
    for (const path of [...icons.map((i) => new URL(i.src).pathname), '/apple-touch-icon.png']) {
      const png = readFileSync(`public${path}`)
      const size = icons.find((i) => i.src.endsWith(path))?.sizes[0] ?? '180x180'
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, path).toBe(size)
      expect(cornerAlphas(png), path).toEqual([0, 0, 0, 0])
    }
  })

  it('captures clientInfo (name, version, model) on initialize', async () => {
    const seen: unknown[] = []
    await handleMcpMessage(
      { userId: 'u1', via: 'mcp', runId: 'run', grantId: 'grant' },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          clientInfo: { name: 'claude-ai', version: '2.1.0', model: 'claude-sonnet-4' },
        },
      },
      { onClientInfo: (info) => void seen.push(info) },
    )
    expect(seen).toEqual([{ name: 'claude-ai', version: '2.1.0', model: 'claude-sonnet-4' }])
  })
})

describe('getting-started guide', () => {
  const actor = { userId: 'u1', via: 'mcp', runId: 'run', grantId: 'grant' } as const
  const rpc = (method: string, params: object = {}) => handleMcpMessage(actor, { jsonrpc: '2.0', id: 1, method, params })

  it('initialize advertises prompts and resources, with instructions short enough that clients keep them whole', async () => {
    const { result } = (await rpc('initialize')) as { result: { capabilities: object; instructions: string } }
    expect(Object.keys(result.capabilities)).toEqual(['tools', 'prompts', 'resources', 'extensions'])
    expect(result.instructions).toContain(GETTING_STARTED)
    expect(result.instructions).toContain(GUIDE_URI)
    expect(result.instructions.length).toBeLessThan(4000)
  })

  it('serves every listed prompt, opening with the prompt the MCP page copies', async () => {
    const { result } = (await rpc('prompts/list')) as { result: { prompts: { name: string }[] } }
    expect(result.prompts.map((p) => p.name)).toEqual([GETTING_STARTED])
    const got = (await rpc('prompts/get', { name: GETTING_STARTED })) as { result: { messages: { role: string; content: { type: string; text: string } }[] } }
    expect(got.result.messages).toHaveLength(1)
    expect(got.result.messages[0]).toMatchObject({ role: 'user', content: { type: 'text' } })
    expect(got.result.messages[0].content.text.startsWith(ONBOARDING_PROMPT)).toBe(true)
  })

  it('serves every listed resource, and has no templates', async () => {
    const { result } = (await rpc('resources/list')) as { result: { resources: { uri: string }[] } }
    expect(result.resources.map((r) => r.uri)).toEqual([GUIDE_URI])
    expect(await rpc('resources/read', { uri: GUIDE_URI })).toMatchObject({ result: { contents: [{ uri: GUIDE_URI, mimeType: 'text/markdown', text: GUIDE }] } })
    expect(await rpc('resources/templates/list')).toMatchObject({ result: { resourceTemplates: [] } })
  })

  it('answers an unknown prompt or resource with its JSON-RPC error', async () => {
    expect(await rpc('prompts/get', { name: 'nope' })).toMatchObject({ error: { code: -32602 } })
    expect(await rpc('prompts/get')).toMatchObject({ error: { code: -32602 } })
    expect(await rpc('resources/read', { uri: 'glendy://nope' })).toMatchObject({ error: { code: -32002, data: { uri: 'glendy://nope' } } })
  })

  it('names only tools the server has', () => {
    const tools = new Set(MCP_TOOLS.map(({ tool }) => tool.name))
    const verbs = new Set([...tools].map((name) => name.split('_')[0]))
    // The guide holds the instructions and the onboarding prompt. Any snake_case word that starts like a tool must be one.
    const named = [...new Set((GUIDE + IMAGE_SKILL + commentsPrompt('c1')).match(/\b[a-z]+(?:_[a-z]+)+\b/g))].filter((word) => verbs.has(word.split('_')[0]) && word !== GETTING_STARTED)
    expect(named.length).toBeGreaterThan(30)
    expect(named.filter((word) => !tools.has(word))).toEqual([])
  })
})

describe('the generate-image skill', () => {
  const actor = { userId: 'u1', via: 'mcp', runId: 'run', grantId: 'grant' } as const
  const rpc = async (method: string, params: object = {}) => (await handleMcpMessage(actor, { jsonrpc: '2.0', id: 1, method, params })) as unknown as { result: never; error?: { code: number } }

  it('is served as an MCP skill, a resource and a prompt, all the same text', async () => {
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'true'
    const init: { capabilities: { extensions: object }; instructions: string } = (await rpc('initialize')).result
    expect(init.instructions).toContain(IMAGE_SKILL_URI)
    expect(init.instructions.length).toBeLessThan(4000)
    expect(init.capabilities.extensions).toEqual({ 'io.modelcontextprotocol/skills': {} })

    const list: { skills: { uri: string; frontmatter: Record<string, string>; resources: { uri: string; digest: string; size: number }[] }[] } = (await rpc('skills/list')).result
    expect(list).toMatchObject({ resultType: 'complete', ttlMs: expect.any(Number), cacheScope: 'public', skills: [{ uri: 'skill://generate-image/SKILL.md' }] })
    const [skill] = list.skills
    expect((await rpc('skills/get', { uri: skill.uri })).result).toMatchObject({ resultType: 'complete', skill })

    const read: { contents: { text: string; mimeType: string }[] } = (await rpc('resources/read', { uri: skill.uri })).result
    const { text, mimeType } = read.contents[0]
    expect(mimeType).toBe('text/markdown')
    // A client checks the file against the listed size and digest, and the listed frontmatter must be the file's own.
    expect(skill.resources).toEqual([{ uri: skill.uri, digest: `sha256:${createHash('sha256').update(text).digest('hex')}`, size: Buffer.byteLength(text) }])
    expect(text.startsWith(`---\nname: ${skill.frontmatter.name}\ndescription: ${skill.frontmatter.description}\n---\n`)).toBe(true)
    expect(skill.frontmatter.description).not.toMatch(/: | #/)

    const resources: { resources: object[] } = (await rpc('resources/list')).result
    expect(resources.resources[1]).toEqual({ uri: skill.uri, ...skill.frontmatter, title: expect.any(String), mimeType: 'text/markdown' })
    const prompts: { prompts: object[] } = (await rpc('prompts/list')).result
    expect(prompts.prompts[1]).toEqual({ name: 'generate_image', title: expect.any(String), description: skill.frontmatter.description })
    expect((await rpc('prompts/get', { name: 'generate_image' })).result).toMatchObject({ messages: [{ role: 'user', content: { type: 'text', text } }] })
  })

  it("is not offered while billing is off, like its tool", async () => {
    const init: { instructions: string } = (await rpc('initialize')).result
    expect(init.instructions).not.toContain('wallet')
    expect((await rpc('skills/list')).result).toMatchObject({ skills: [] })
    expect((await rpc('skills/get', { uri: IMAGE_SKILL_URI })).error?.code).toBe(-32602)
    expect((await rpc('resources/read', { uri: IMAGE_SKILL_URI })).error?.code).toBe(-32002)
    expect((await rpc('prompts/get', { name: 'generate_image' })).error?.code).toBe(-32602)
  })
})

describe('MCP tools & JSON Schema generation', () => {
  it('converts every tool input schema cleanly using input mode so defaulted fields stay optional', () => {
    const tools = listMcpTools()
    expect(tools.length).toBeGreaterThanOrEqual(29)

    const createCarousel = tools.find((t) => t.name === 'create_carousel')
    expect(createCarousel).toBeDefined()
    const createRequired = (createCarousel?.inputSchema.required as string[] | undefined) ?? []
    expect(createRequired).not.toContain('aspect')

    const createFrame = tools.find((t) => t.name === 'create_frame')
    expect(createFrame).toBeDefined()
    const frameRequired = (createFrame?.inputSchema.required as string[] | undefined) ?? []
    expect(frameRequired).toEqual(expect.arrayContaining(['carouselId', 'frames']))
    expect((createFrame?.inputSchema as { properties: { frames: { items: { required?: string[] } } } }).properties.frames.items.required ?? []).not.toContain('layers')

    const uploadMedia = tools.find((t) => t.name === 'upload_media')
    expect(uploadMedia).toBeDefined()
    expect(uploadMedia?.inputSchema.type).toBe('object')

    const duplicateCarouselTool = tools.find((t) => t.name === 'duplicate_carousel')
    expect(duplicateCarouselTool).toBeDefined()
    expect(duplicateCarouselTool?.annotations).toMatchObject({ idempotentHint: true, openWorldHint: false })
  })
})

describe('MCP upload_media -> list_uploads -> create_frame flow', () => {
  it('uploads into the brand of the carousel named, not the first brand, and refuses both ids or another creator', async () => {
    sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b3', 'u1', 'Second Studio')`)
    const { actor } = await issueGrant('u1')
    const { actor: otherActor } = await issueGrant('u2')
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const call = async (name: string, args: Record<string, unknown>, who = actor) => {
      const res = await handleMcpMessage(who, { jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name, arguments: args } })
      return (res as { result: { structuredContent: Record<string, unknown> } }).result.structuredContent
    }
    const carouselId = ((await call('create_carousel', { brandId: 'b3', title: 'Second deck' })).carousel as { id: string }).id

    expect(await call('upload_media', { carouselId, dataBase64: png })).toMatchObject({ ok: true, brandId: 'b3' })
    expect(await call('upload_media', { dataBase64: png })).toMatchObject({ ok: true, brandId: 'b1' })
    expect(await call('upload_media', { carouselId, brandId: 'b3', dataBase64: png })).toMatchObject({ ok: false, error: 'invalid_input', issues: [{ path: 'brandId', received: '"b3"' }] })
    expect(await call('upload_media', { carouselId, dataBase64: png }, otherActor)).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
  })

  it('uploads an image via MCP, finds it with list_uploads, uses it in create_frame, and enforces brand isolation', async () => {
    const { actor } = await issueGrant('u1')
    const { actor: otherActor } = await issueGrant('u2')
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

    const call = async (name: string, args: Record<string, unknown>, who = actor) => {
      const res = await handleMcpMessage(who, { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name, arguments: args } })
      expect(res && 'result' in res).toBe(true)
      return (res as { result: { structuredContent: Record<string, unknown>; isError: boolean } }).result
    }

    const uploaded = await call('upload_media', { dataBase64: pngBase64, fileName: 'hero.png', name: 'Hero shot' })
    expect(uploaded.isError).toBe(false)
    expect(uploaded.structuredContent).toMatchObject({
      ok: true,
      brandId: 'b1',
      name: 'Hero shot',
      kind: 'photo',
      contentType: 'image/png',
      width: 1,
      height: 1,
      analysis: 'queued',
    })
    const uploadId = uploaded.structuredContent.uploadId as string
    expect(uploadId).toMatch(/^as_/)
    expect(startedAnalysis).toEqual([{ id: `${uploadId}-1`, params: { assetId: uploadId, attempt: 1 } }])

    // Another user cannot upload into b1.
    const forbiddenUpload = await call('upload_media', { brandId: 'b1', dataBase64: pngBase64 }, otherActor)
    expect(forbiddenUpload.isError).toBe(true)
    expect(forbiddenUpload.structuredContent).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })

    // Create a scratch carousel, find the upload via list_uploads, and attach it with create_frame.
    const created = await call('create_carousel', { title: 'Upload Deck', aspect: '4:5' })
    expect(created.isError).toBe(false)
    const carouselId = (created.structuredContent.carousel as { id: string }).id
    expect(created.structuredContent.url).toBe(`http://localhost:3000/carousels/${created.structuredContent.conversionId}/${carouselId}`)

    const found = await call('list_uploads', { carouselId, query: null })
    expect(found.isError).toBe(false)
    expect(found.structuredContent.uploads).toContainEqual({ uploadId, name: 'Hero shot', width: 1, height: 1, carouselCount: 0, createdAt: expect.any(String) })

    // A portion with limit, then the rest from nextCursor.
    const second = (await call('upload_media', { dataBase64: pngBase64, fileName: 'b.png', name: 'Second shot' })).structuredContent.uploadId as string
    const first = await call('list_uploads', { carouselId, query: null, limit: 1 })
    expect(first.structuredContent).toMatchObject({ ok: true, uploads: [expect.anything()], nextCursor: expect.any(String) })
    const rest = await call('list_uploads', { carouselId, query: null, cursor: first.structuredContent.nextCursor })
    expect(rest.structuredContent).toMatchObject({ ok: true, uploads: [expect.anything()], nextCursor: null })
    const paged = [first, rest].flatMap((r) => (r.structuredContent.uploads as { uploadId: string }[]).map((u) => u.uploadId))
    expect(paged.sort()).toEqual([uploadId, second].sort())
    expect((await call('list_uploads', { carouselId, query: null, cursor: 'nope' })).structuredContent).toEqual({ ok: false, error: 'bad_cursor' })

    // Headless: by brand with no carousel, oldest first is newest first reversed, and nothing is in a carousel yet.
    const listed = async (args: Record<string, unknown>) => ((await call('list_uploads', { query: null, ...args })).structuredContent.uploads as { uploadId: string }[]).map((u) => u.uploadId)
    expect(await listed({ brandId: 'b1', sort: 'oldest' })).toEqual((await listed({ brandId: 'b1' })).reverse())
    expect(await listed({ brandId: 'b1', used: 'used' })).toEqual([])
    expect(await listed({ brandId: 'b1', used: 'unused' })).toHaveLength(2)
    expect((await call('list_uploads', { carouselId, brandId: 'b1', query: null })).structuredContent).toEqual({ ok: false, error: 'invalid_input', issues: [{ path: 'brandId', message: 'Give carouselId or brandId, not both.', received: '"b1"', expected: 'omitted when carouselId is given' }] })
    // What Claude Code sent on Dec 22-24, 2026: no carouselId, no brandId. The first brand's uploads, as for upload_media.
    const firstBrand = await listed({ brandId: 'b1' })
    expect((await call('list_uploads', {})).structuredContent).toMatchObject({ ok: true, nextCursor: null })
    expect(await listed({})).toEqual(firstBrand)
    expect((await call('list_uploads', { limit: 1 })).structuredContent).toMatchObject({ ok: true, uploads: [{ uploadId: firstBrand[0] }] })
    // A bad field says which one, what came, and what fits.
    expect((await call('list_uploads', { limit: '10', sort: 'popular' })).structuredContent).toEqual({
      ok: false,
      error: 'invalid_input',
      issues: [
        { path: 'sort', message: expect.any(String), received: '"popular"', expected: 'one of "newest", "oldest"' },
        { path: 'limit', message: 'Invalid input: expected number, received string', received: '"10"', expected: 'number' },
      ],
    })
    expect((await call('list_uploads', { brandId: 'b1', query: null }, otherActor)).structuredContent).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })

    const frame = await call('create_frame', {
      carouselId,
      frames: [{ layers: [{ type: 'photo', x: 0, y: 0, w: 1, h: 1, opacity: 1, photoId: uploadId, crop: { cx: 0.5, cy: 0.5, zoom: 1 } }] }],
    })
    expect(frame.isError).toBe(false)

    const board = await call('get_carousel', { carouselId })
    expect(board.isError).toBe(false)
    const frames = board.structuredContent.frames as { id: string; layers: { type: string; photoId?: string }[] }[]
    expect(frames[0]?.layers[0]?.type).toBe('photo')
    expect(frames[0]?.layers[0]?.photoId).toMatch(/^ph_/)

    expect((await call('update_upload', { uploadId: second, name: 'Renamed' }, otherActor)).structuredContent).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect((await call('update_upload', { uploadId: second, name: ' Renamed ' })).structuredContent).toEqual({ ok: true })
    expect((await call('list_uploads', { brandId: 'b1', query: null })).structuredContent.uploads).toContainEqual(expect.objectContaining({ uploadId: second, name: 'Renamed' }))
    expect((await call('delete_uploads', { uploadIds: [second, 'as_gone'] }, otherActor)).structuredContent).toEqual({ ok: true, deleted: [], missing: [second, 'as_gone'] })
    expect((await call('delete_uploads', { uploadIds: [second, 'as_gone'] })).structuredContent).toEqual({ ok: true, deleted: [second], missing: ['as_gone'] })
    expect(await listed({ brandId: 'b1' })).toEqual([uploadId])
  })

  it('matches the board chat carousel tools exactly, keeps ask_questions chat-only, and drops legacy version tools', async () => {
    // Full registry parity check runs with hosted AI enabled so every shared tool is advertised.
    const testEnv = env as unknown as Record<string, unknown>
    testEnv.GLENDY_AGENT_ENABLED = 'true'
    testEnv.COMMENT_AUTO_REPLY_ENABLED = 'true'
    testEnv.VIDEO_EDITING_ENABLED = 'true'
    const mcpNames = listMcpTools().map((t) => t.name)
    const chatNames = CHAT_TOOLS.map((t) => t.name)
    const registryNames = CAROUSEL_TOOLS.map((t) => t.name)
    const mcpOnlyNames = new Set(MCP_ONLY_TOOLS.map((t) => t.tool.name))

    expect(new Set(mcpNames).size).toBe(mcpNames.length)
    expect(new Set(chatNames).size).toBe(chatNames.length)

    // Every board chat tool except interactive ask_questions is available over MCP.
    expect(chatNames.filter((name) => !mcpNames.includes(name))).toEqual(['ask_questions'])
    expect(mcpNames).not.toContain('ask_questions')

    // Both surfaces share the exact same board tool registry (CHAT_TOOLS adds only list_styles + ask_questions).
    expect(chatNames.filter((name) => name !== 'ask_questions' && name !== 'list_styles')).toEqual(registryNames)
    expect(mcpNames.filter((name) => !mcpOnlyNames.has(name))).toEqual(registryNames)
    expect(Object.keys(CAROUSEL_TOOL_META).sort()).toEqual([...registryNames].sort())

    // The image reads, uploads and captions are shared tools, so the chat and MCP clients both have them.
    for (const name of ['get_frame', 'get_photo', 'get_transcript', 'update_upload', 'delete_uploads', 'draft_caption', 'upload_media']) {
      expect(mcpNames).toContain(name)
      expect(chatNames).toContain(name)
      expect(mcpOnlyNames.has(name)).toBe(false)
    }

    // One verb per kind of call: reads are get_ (one, by id) or list_ (many, filtered); writes are create_, update_,
    // delete_; anything else is a named action. A new tool picks from these, or this list grows on purpose.
    const VERBS = new Set(['get', 'list', 'create', 'update', 'delete', 'convert', 'generate', 'retry', 'export', 'duplicate', 'undo', 'redo', 'cut', 'remove', 'draft', 'schedule', 'reschedule', 'cancel', 'upload', 'request', 'finalize', 'ask', 'import', 'sync', 'set', 'verify', 'add', 'reply', 'edit', 'resolve'])
    for (const name of new Set([...mcpNames, ...chatNames])) expect(VERBS.has(name.split('_')[0]), name).toBe(true)

    // The signed upload tools need a local disk, which the board chat doesn't have, so only MCP clients get them.
    for (const name of ['request_media_upload', 'finalize_media_upload']) {
      expect(mcpOnlyNames.has(name)).toBe(true)
      expect(mcpNames).toContain(name)
      expect(chatNames).not.toContain(name)
    }

    // Frame duplication and slide layouts reach both agents through the one registry.
    const schemaOf = (tools: { name: string; inputSchema?: unknown }[], name: string) => JSON.stringify(tools.find((t) => t.name === name)?.inputSchema)
    for (const tools of [listMcpTools(), CHAT_TOOLS]) {
      expect(schemaOf(tools, 'update_carousel')).toContain('"frame.duplicate"')
      expect(schemaOf(tools, 'update_carousel')).toContain('"slide.addLayout"')
      expect(schemaOf(tools, 'create_frame')).toContain('"layout"')
    }

    // update_carousel advertises exactly the ops it accepts, and its description names each of them.
    const slideId = 'sl_slide0001'
    const slide = { id: slideId, layers: [] }
    const layerId = 'ly_text0001'
    const samples: Record<Op['op'] | 'frame.duplicate' | 'slide.addLayout', object> = {
      'slide.add': { after: null, slide },
      'slide.remove': { slideId },
      'slide.replace': { slideId, slide },
      'slide.setBackground': { slideId, background: null },
      'slide.move': { slideId, toIndex: 0 },
      'frame.place': { slideId, x: 0, y: 0 },
      'frame.unplace': { slideId },
      'pool.add': { slide },
      'slide.link': { slideId, toIndex: 0, swap: false },
      'slide.unlink': { slideId },
      'slot.add': {},
      'slot.remove': { index: 0 },
      'layer.add': { slideId, layer: defaultTextLayer({ id: layerId }) },
      'layer.update': { slideId, layerId, patch: {} },
      'layer.remove': { slideId, layerId },
      'layer.move': { slideId, layerId, toIndex: 0 },
      'doc.setAspect': { aspect: '4:5' },
      'doc.setTitle': { title: 'Salt' },
      'frame.duplicate': { frameId: slideId },
      'slide.addLayout': { layout: SLIDE_LAYOUTS[0].id },
    }
    expect(Object.keys(samples).sort()).toEqual([...Op.options.map((o) => o.shape.op.value), 'frame.duplicate', 'slide.addLayout'].sort())
    const updateCarousel = CAROUSEL_TOOLS.find((t) => t.name === 'update_carousel')
    const parse = (op: string) => updateCarousel?.input.safeParse({ carouselId: 'ca_carousel1', ops: [{ op, ...samples[op as keyof typeof samples] }] })
    const accepted = Object.keys(samples).filter((op) => parse(op)?.success)
    const advertised: string[] = []
    const collectOps = (node: unknown): void => {
      if (typeof node !== 'object' || node === null) return
      const op = (node as { properties?: { op?: { const?: string } } }).properties?.op?.const
      if (op) advertised.push(op)
      Object.values(node).forEach(collectOps)
    }
    const mcpUpdate = listMcpTools().find((t) => t.name === 'update_carousel')
    collectOps((mcpUpdate?.inputSchema as { properties: { ops: unknown } }).properties.ops)
    expect(advertised.sort()).toEqual(accepted.sort())
    for (const op of accepted) expect(mcpUpdate?.description).toContain(op)
    // A layer op still gets an error that names the tool to use instead.
    expect(JSON.stringify(parse('pool.add')?.error?.issues)).toContain('create_frame')

    // Every shared tool reads the same to both agents: its description, and MCP's schema less the fields the chat fills.
    const less = (schema: { properties?: Record<string, unknown>; required?: string[] }) => ({
      ...schema,
      properties: Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([key]) => !FILLED.has(key))),
      required: (schema.required ?? []).filter((key) => !FILLED.has(key)),
    })
    for (const name of registryNames.filter((n) => !READS_ANY_CAROUSEL.has(n))) {
      const mcp = listMcpTools().find((t) => t.name === name)
      const chat = CHAT_TOOLS.find((t) => t.name === name)
      expect({ name, description: chat?.description, inputSchema: chat?.inputSchema }).toEqual({ name, description: mcp?.description, inputSchema: less(mcp?.inputSchema ?? {}) })
    }
    // The reads that may name another carousel of the brand keep carouselId in the chat, optional there.
    for (const name of READS_ANY_CAROUSEL) {
      const mcp = listMcpTools().find((t) => t.name === name)?.inputSchema as { properties: Record<string, unknown>; required: string[] }
      const chat = CHAT_TOOLS.find((t) => t.name === name)?.inputSchema as { properties: Record<string, unknown>; required: string[] }
      expect(mcp.required).toContain('carouselId')
      expect(Object.keys(chat.properties).sort()).toEqual(Object.keys(mcp.properties).filter((k) => k !== 'batchId').sort())
      expect(chat.required).not.toContain('carouselId')
    }
    // Writes never take another carousel in the chat: import_frames names its source as sourceCarouselId.
    const chatImport = CHAT_TOOLS.find((t) => t.name === 'import_frames')?.inputSchema as { properties: Record<string, unknown> }
    expect(Object.keys(chatImport.properties)).not.toContain('carouselId')
    expect(Object.keys(chatImport.properties)).toContain('sourceCarouselId')
    expect((CHAT_TOOLS.find((t) => t.name === 'create_frame')?.inputSchema as { properties: { frames: { items: { required?: string[] } } } }).properties.frames.items.required ?? []).not.toContain('layers')

    // The paged tools take the one paging contract, limit and cursor, on both surfaces.
    const paging = toolInputSchema(PageArgs).properties
    for (const tools of [listMcpTools(), CHAT_TOOLS]) {
      for (const name of ['get_style', 'list_uploads', 'list_posts']) {
        const { properties } = tools.find((t) => t.name === name)?.inputSchema as { properties: Record<string, unknown> }
        expect({ name, limit: properties.limit, cursor: properties.cursor }).toEqual({ name, ...(paging as object) })
      }
    }

    // list_uploads sorts, filters by use, and takes a brand or a carousel on MCP; the chat fills the carousel in.
    for (const tools of [listMcpTools(), CHAT_TOOLS]) {
      const { properties } = tools.find((t) => t.name === 'list_uploads')?.inputSchema as { properties: Record<string, unknown> }
      expect(Object.keys(properties)).toEqual(expect.arrayContaining(['query', 'sort', 'used', 'limit', 'cursor']))
    }
    const findUploadsMcp = listMcpTools().find((t) => t.name === 'list_uploads')?.inputSchema as { properties: Record<string, unknown> }
    expect(Object.keys(findUploadsMcp.properties)).toEqual(expect.arrayContaining(['carouselId', 'brandId']))
    const findUploadsChat = CHAT_TOOLS.find((t) => t.name === 'list_uploads')?.inputSchema as { properties: Record<string, unknown> }
    expect(Object.keys(findUploadsChat.properties)).not.toContain('brandId')

    // Creating a carousel from uploads is a lifecycle tool, MCP only.
    expect(JSON.stringify(listMcpTools().find((t) => t.name === 'create_carousel')?.inputSchema)).toContain('"uploadIds"')

    // Retired version-based slide tools are absent from both surfaces and rejected by MCP dispatch.
    const { actor } = await issueGrant('u1')
    const listed = await handleMcpMessage(actor, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(listed && 'result' in listed ? (listed.result as { tools: { name: string }[] }).tools.map((t) => t.name) : []).toEqual(mcpNames)
    for (const retired of ['add_photo', 'replace_photo', 'update_layer', 'remove_layer', 'move_layer', 'edit_slide', 'list_versions', 'use_version']) {
      expect(mcpNames).not.toContain(retired)
      expect(chatNames).not.toContain(retired)
      expect(await executeMcpTool(actor, retired, {})).toEqual({ kind: 'unknown_tool' })
    }
  })

  it('answers a tool that throws with an isError result, not an HTTP 500', async () => {
    const { actor } = await issueGrant('u1')
    const getCarousel = CAROUSEL_TOOLS.find((t) => t.name === 'get_carousel')!
    const run = vi.spyOn(getCarousel, 'run').mockRejectedValueOnce(new Error('D1_ERROR: too many SQL variables'))
    vi.spyOn(console, 'error').mockImplementationOnce(() => {})
    const answer = await handleMcpMessage(actor, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_carousel', arguments: { carouselId: 'c1' } } })
    expect(answer).toMatchObject({ id: 7, result: { isError: true, structuredContent: { ok: false, error: 'internal_error' } } })
    run.mockRestore()
  })
})

describe('MCP protocol & board workflow', () => {
  it('runs initialize, tools/list, scratch carousel creation, board editing, attribution, undo, and cross-user isolation', async () => {
    const { actor } = await issueGrant('u1')
    const { actor: otherActor } = await issueGrant('u2')

    const init = await handleMcpMessage(actor, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } },
    })
    expect(init).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: '2025-06-18', capabilities: { tools: { listChanged: false } } },
    })

    expect(await handleMcpMessage(actor, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
    expect(await handleMcpMessage(actor, { jsonrpc: '2.0', id: 2, method: 'ping' })).toEqual({ jsonrpc: '2.0', id: 2, result: {} })

    const unknown = await handleMcpMessage(actor, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'no_such_tool', arguments: {} } })
    expect(unknown).toMatchObject({ error: { code: -32602 } })

    const call = async (name: string, args: Record<string, unknown>, who = actor) => {
      const res = await handleMcpMessage(who, { jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name, arguments: args } })
      expect(res && 'result' in res).toBe(true)
      return (res as { result: { structuredContent: Record<string, unknown>; isError: boolean } }).result
    }

    const brands = await call('list_brands', {})
    expect(brands.isError).toBe(false)
    expect(brands.structuredContent.brands).toMatchObject([{ id: 'b1', name: 'Ada Studio' }])

    const requestId = crypto.randomUUID()
    const created = await call('create_carousel', { title: 'MCP OAuth Deck', aspect: '4:5', requestId })
    expect(created.isError).toBe(false)
    const carouselId = (created.structuredContent.carousel as { id: string }).id
    expect(carouselId).toBe(requestId)

    const batchId = crypto.randomUUID()
    const frame = await call('create_frame', {
      carouselId,
      batchId,
      frames: [
        {
          background: '#ffffff',
          layers: [
            {
              type: 'text',
              x: 0.1,
              y: 0.2,
              w: 0.8,
              opacity: 1,
              text: 'Hello from OAuth MCP',
              font: 'TikTok Sans',
              size: 0.08,
              weight: 700,
              color: '#18181b',
              align: 'center',
              outline: null,
              background: null,
            },
          ],
        },
      ],
    })
    expect(frame.isError).toBe(false)
    const [frameId] = frame.structuredContent.frameIds as string[]

    const retryFrame = await call('create_frame', { carouselId, batchId, frames: [{ background: '#ffffff' }] })
    expect(retryFrame.structuredContent.frameIds).toEqual([frameId])

    const linked = await call('update_carousel', { carouselId, ops: [{ op: 'slide.link', slideId: frameId, toIndex: 0, swap: true }] })
    expect(linked.isError).toBe(false)

    // Preview returns MCP image content alongside JSON metadata, without leaking base64 into text or structuredContent.
    const previewRes = await handleMcpMessage(actor, {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'get_frame', arguments: { carouselId, frameId } },
    })
    expect(previewRes && 'result' in previewRes).toBe(true)
    const preview = (previewRes as {
      result: {
        content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>
        structuredContent: Record<string, unknown>
        isError: boolean
      }
    }).result
    expect(preview.isError).toBe(false)
    expect(preview.content).toHaveLength(2)
    expect(preview.content[0]?.type).toBe('text')
    expect(preview.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString('base64'),
    })
    expect(preview.structuredContent).toMatchObject({
      ok: true,
      carouselId,
      frameId,
      slide: 1,
      aspect: '4:5',
      width: 540,
      height: 675,
      mimeType: 'image/jpeg',
      background: '#ffffff',
      layers: [{ type: 'text', text: 'Hello from OAuth MCP', font: 'TikTok Sans', weight: 700, color: '#18181b' }],
    })
    expect(preview.structuredContent).not.toHaveProperty('data')
    expect(preview.content[0]?.text).not.toContain(preview.content[1]!.data!)

    // Preview by 1-based Final Carousel slide number also works, and cross-user preview is blocked.
    const previewBySlide = await call('get_frame', { carouselId, slide: 1 })
    expect(previewBySlide.isError).toBe(false)
    expect(previewBySlide.structuredContent.frameId).toBe(frameId)

    const otherPreview = await call('get_frame', { carouselId, frameId }, otherActor)
    expect(otherPreview.isError).toBe(true)
    expect(otherPreview.structuredContent).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })

    // One get_frame reads several frames: one result per entry, in order, and the images of those that rendered.
    const framesRes = (await handleMcpMessage(actor, {
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'get_frame', arguments: { carouselId, frames: [{ frameId }, { slide: 1 }, { frameId: 'sl_nope0000' }] } },
    })) as { result: { content: Array<{ type: string }>; structuredContent: Record<string, unknown>; isError: boolean } }
    expect(framesRes.result.isError).toBe(false)
    expect(framesRes.result.structuredContent).toMatchObject({
      ok: true,
      frames: [
        { ok: true, frameId, slide: 1, layers: [{ text: 'Hello from OAuth MCP' }] },
        { ok: true, frameId, slide: 1 },
        { ok: false, error: 'not_found', frameId: 'sl_nope0000' },
      ],
    })
    expect(framesRes.result.content.filter((c) => c.type === 'image')).toHaveLength(2)
    expect((await call('get_frame', { carouselId, frameId, frames: [{ slide: 1 }] })).structuredContent.error).toBe('invalid_input')
    expect((await call('get_frame', { carouselId, frames: [{ frameId: 'sl_nope0000' }] }, otherActor)).structuredContent).toMatchObject({ ok: false, error: 'not_found' })

    const revs = await call('list_carousel_revisions', { carouselId })
    const revisions = revs.structuredContent.revisions as { revision: number; actor: { via: string; runId: string | null } }[]
    expect(revisions.length).toBeGreaterThanOrEqual(3)
    for (const r of revisions) {
      expect(r.actor.via).toBe('mcp')
      expect(r.actor.runId).toBe(actor.grantId)
    }

    const undo = await call('undo_carousel', { carouselId, revision: linked.structuredContent.revision as number })
    expect(undo.isError).toBe(false)

    const denied = await call('get_carousel', { carouselId }, otherActor)
    expect(denied.isError).toBe(true)
    expect(denied.structuredContent.error).toBe('not_found')

    const batchRes = await handleMcpPayload(actor, [
      { jsonrpc: '2.0', id: 'a', method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
    ])
    expect(batchRes).toEqual([{ jsonrpc: '2.0', id: 'a', result: {} }])
  })

  it('holds any number of frames: 7 linked slides, 40 board frames, then 30 slots', async () => {
    const { actor } = await issueGrant('u1')
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await handleMcpMessage(actor, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
      const { structuredContent, isError } = (res as { result: { structuredContent: Record<string, unknown>; isError: boolean } }).result
      expect(isError, JSON.stringify(structuredContent)).toBe(false)
      return structuredContent
    }
    const created = await call('create_carousel', { title: 'Style comparison', aspect: '4:5', requestId: crypto.randomUUID() })
    const carouselId = (created.carousel as { id: string }).id
    const createFrames = async (frames: { x: number; y: number }[]) => (await call('create_frame', { carouselId, frames })).frameIds as string[]
    const toLink = await createFrames(Array.from({ length: 6 }, (_, i) => ({ x: i * 1.2, y: 0 })))
    await call('update_carousel', { carouselId, ops: toLink.map((slideId) => ({ op: 'slide.link', slideId, toIndex: 99, swap: false })) })
    expect(await createFrames(Array.from({ length: 40 }, (_, i) => ({ x: (i % 7) * 1.2, y: 1.3 + Math.floor(i / 7) * 1.3 })))).toHaveLength(40)

    const board = await call('get_carousel', { carouselId })
    expect(board.slides).toHaveLength(7)
    expect(board.frames).toHaveLength(40)

    await call('update_carousel', { carouselId, ops: Array.from({ length: 23 }, () => ({ op: 'slot.add' })) })
    expect((await call('get_carousel', { carouselId })).slots).toHaveLength(30)
  })
})

describe('MCP HTTP adapter (OAuth 2.1 discovery + CORS)', () => {
  it('returns 401 with resource_metadata challenge, supports CORS, and enforces OAuth Bearer tokens', async () => {
    const { accessToken } = await issueGrant('u1')

    // Missing Bearer -> 401 with resource_metadata and no error="invalid_token".
    const noAuth = await receiveMcpRequest(new Request('http://localhost:3000/api/mcp', { method: 'POST', body: '{}' }))
    expect(noAuth.status).toBe(401)
    expect(noAuth.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/api/mcp", scope="mcp"',
    )
    expect(noAuth.headers.get('access-control-allow-origin')).toBe('*')
    expect(noAuth.headers.get('access-control-expose-headers')).toContain('WWW-Authenticate')

    // Invalid Bearer -> 401 with error="invalid_token".
    const badAuth = await receiveMcpRequest(
      new Request('http://localhost:3000/api/mcp', {
        method: 'POST',
        headers: { authorization: 'Bearer glendy_at_bogus_token_value_123456' },
        body: '{}',
      }),
    )
    expect(badAuth.status).toBe(401)
    expect(badAuth.headers.get('www-authenticate')).toContain('error="invalid_token"')

    // Unauthenticated GET returns 401 discovery challenge; authenticated GET returns 405.
    const unauthGet = await receiveUnsupportedMcpMethod(new Request('http://localhost:3000/api/mcp', { method: 'GET' }))
    expect(unauthGet.status).toBe(401)
    const authGet = await receiveUnsupportedMcpMethod(
      new Request('http://localhost:3000/api/mcp', { method: 'GET', headers: { authorization: `Bearer ${accessToken}` } }),
    )
    expect(authGet.status).toBe(405)

    // Cross-origin browser request (e.g. MCP Inspector / Claude.ai) succeeds with Bearer token.
    const init = await receiveMcpRequest(
      new Request('http://localhost:3000/api/mcp', {
        method: 'POST',
        headers: {
          origin: 'https://claude.ai',
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION } }),
      }),
    )
    expect(init.status).toBe(200)
    expect(init.headers.get('access-control-allow-origin')).toBe('*')
  })
})

describe('Free-tier weekly MCP quota enforcement', () => {
  it('excludes protocol/discovery/invalid calls, counts batches across grants, and blocks at the limit without side effects', async () => {
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'true'
    const { actor: grantA } = await issueGrant('u1')
    const { actor: grantB } = await issueGrant('u1')

    const usageCount = () =>
      ((sqlite.prepare(`SELECT coalesce(sum(call_count), 0) AS n FROM agent_call_free_weekly_usage WHERE user_id = 'u1'`).get() as { n: number })?.n ?? 0)

    // Discovery, lifecycle, unknown tool, and invalid arguments do not consume weekly quota.
    await handleMcpMessage(grantA, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: LATEST_PROTOCOL_VERSION },
    })
    await handleMcpMessage(grantA, { jsonrpc: '2.0', method: 'notifications/initialized' })
    await handleMcpMessage(grantA, { jsonrpc: '2.0', id: 2, method: 'ping' })
    await handleMcpMessage(grantA, { jsonrpc: '2.0', id: 3, method: 'tools/list' })
    await handleMcpMessage(grantA, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'does_not_exist', arguments: {} } })
    await handleMcpMessage(grantA, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'create_carousel', arguments: { aspect: 'invalid-aspect' } },
    })
    expect(usageCount()).toBe(0)

    // Batch of 2 valid tools/call across grantA consumes 2 calls.
    const batch = await handleMcpPayload(grantA, [
      { jsonrpc: '2.0', id: 'b1', method: 'tools/call', params: { name: 'list_styles', arguments: { brandId: 'b1' } } },
      { jsonrpc: '2.0', id: 'b2', method: 'tools/call', params: { name: 'list_styles', arguments: { brandId: 'b1' } } },
    ])
    expect(Array.isArray(batch) && batch.length).toBe(2)
    expect(usageCount()).toBe(2)

    // A second OAuth grant for the same user shares the same weekly bucket.
    await handleMcpMessage(grantB, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'list_styles', arguments: { brandId: 'b1' } } })
    expect(usageCount()).toBe(3)

    // Fast-forward user u1 to the limit and attempt a mutating tool call.
    sqlite.exec(`UPDATE agent_call_free_weekly_usage SET call_count = ${FREE_WEEKLY_MCP_LIMIT} WHERE user_id = 'u1'`)
    const blocked = await handleMcpMessage(grantB, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'create_carousel', arguments: { brandId: 'b1', title: 'Should Not Create' } },
    })
    expect(blocked && 'result' in blocked).toBe(true)
    const result = (blocked as { result: { isError: boolean; structuredContent: Record<string, unknown> } }).result
    expect(result.isError).toBe(true)
    expect(result.structuredContent).toMatchObject({
      ok: false,
      error: 'weekly_free_limit_reached',
      limit: FREE_WEEKLY_MCP_LIMIT,
      used: FREE_WEEKLY_MCP_LIMIT,
    })
    // Prove the tool body did not run.
    const createdCarousels = sqlite.prepare(`SELECT count(*) AS n FROM carousel`).get() as { n: number }
    expect(createdCarousels.n).toBe(0)

    // Self-hosted (BILLING_ENABLED=false) bypasses the limit even when row is at the limit.
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    const unblocked = await handleMcpMessage(grantB, {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'list_styles', arguments: { brandId: 'b1' } },
    })
    expect((unblocked as { result: { isError: boolean } }).result.isError).toBe(false)
  })
})

describe('Free weekly and plan external agent call metering', () => {
  it('leaves list_brands unmetered, shares the free weekly quota across brands, blocks the call past the limit, and is unmetered when self-hosted', async () => {
    const testEnv = env as unknown as Record<string, unknown>
    testEnv.BILLING_ENABLED = 'true'
    sqlite.exec(`INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1_second', 'u1', 'Ada Second', ${Date.now() + 5000})`)

    const { actor } = await issueGrant('u1')
    const freeUsed = () =>
      Number((sqlite.prepare(`SELECT coalesce(sum(call_count), 0) AS n FROM agent_call_free_weekly_usage WHERE user_id = 'u1'`).get() as { n: number }).n)
    const call = async (id: number, name: string, args: Record<string, unknown>) =>
      ((await handleMcpMessage(actor, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })) as {
        result: { isError: boolean; structuredContent: Record<string, unknown> }
      }).result

    expect((await call(1, 'list_brands', {})).isError).toBe(false)
    expect(freeUsed()).toBe(0)

    expect((await call(2, 'create_carousel', { brandId: 'b1', title: 'Metered' })).isError).toBe(false)
    expect(freeUsed()).toBe(1)

    // A not_found target does not consume a call.
    expect((await call(3, 'get_carousel', { carouselId: 'does_not_exist' })).structuredContent.error).toBe('not_found')
    expect(freeUsed()).toBe(1)

    sqlite.prepare(`UPDATE agent_call_free_weekly_usage SET call_count = ? WHERE user_id = 'u1'`).run(FREE_WEEKLY_MCP_LIMIT - 1)
    expect((await call(4, 'list_styles', { brandId: 'b1_second' })).isError).toBe(false)
    expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT)

    const blocked = await call(5, 'create_carousel', { brandId: 'b1', title: 'Blocked' })
    expect(blocked.isError).toBe(true)
    expect(blocked.structuredContent).toMatchObject({
      ok: false,
      error: 'weekly_free_limit_reached',
      used: FREE_WEEKLY_MCP_LIMIT,
      limit: FREE_WEEKLY_MCP_LIMIT,
      remaining: 0,
      resetsAt: expect.stringMatching(/T00:00:00\.000Z$/),
      billingUrl: 'http://localhost:3000/billing?brand=b1',
    })
    expect(String(blocked.structuredContent.message)).toContain('100 / 100 free MCP calls used this week')
    expect((sqlite.prepare(`SELECT count(*) AS n FROM carousel WHERE title = 'Blocked'`).get() as { n: number }).n).toBe(0)
    expect((await call(6, 'list_brands', {})).isError).toBe(false)

    testEnv.BILLING_ENABLED = 'false'
    expect((await call(7, 'create_carousel', { brandId: 'b1_second', title: 'Self Hosted' })).isError).toBe(false)
    expect(freeUsed()).toBe(FREE_WEEKLY_MCP_LIMIT)
  })
})

describe('Hosted AI MCP tool gating', () => {
  const PURE_AI_TOOLS = ['generate_carousel', 'retry_carousel', 'draft_caption', 'remove_captions'] as const

  it('omits pure hosted-AI tools and strips create_carousel styleId/topic from tools/list unless GLENDY_AGENT_ENABLED is true and billing is off', async () => {
    const testEnv = env as unknown as Record<string, unknown>
    const { actor } = await issueGrant('u1')

    const listNamesAndCreateProps = async () => {
      const res = await handleMcpMessage(actor, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
      const tools = (res as { result: { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> } }).result.tools
      const createCarousel = tools.find((t) => t.name === 'create_carousel')
      return {
        names: tools.map((t) => t.name),
        createProps: Object.keys(createCarousel?.inputSchema.properties ?? {}),
      }
    }

    for (const [billing, agent] of [
      ['false', 'false'],
      ['true', 'false'],
      ['true', 'true'],
    ] as const) {
      testEnv.BILLING_ENABLED = billing
      testEnv.GLENDY_AGENT_ENABLED = agent
      const { names, createProps } = await listNamesAndCreateProps()
      for (const tool of PURE_AI_TOOLS) expect(names, `${tool} with billing=${billing} agent=${agent}`).not.toContain(tool)
      expect(names).toContain('create_carousel')
      expect(names).toContain('convert_post')
      expect(createProps).not.toContain('styleId')
      expect(createProps).not.toContain('topic')
    }

    testEnv.BILLING_ENABLED = 'false'
    testEnv.GLENDY_AGENT_ENABLED = 'true'
    const enabled = await listNamesAndCreateProps()
    for (const tool of PURE_AI_TOOLS) expect(enabled.names).toContain(tool)
    expect(enabled.createProps).toContain('styleId')
    expect(enabled.createProps).toContain('topic')
  })

  it('blocks all 5 hosted-AI MCP cases with hosted_ai_disabled and zero external agent call debit when disabled, while keeping blank create_carousel working', async () => {
    const testEnv = env as unknown as Record<string, unknown>
    testEnv.BILLING_ENABLED = 'true'

    const { actor } = await issueGrant('u1')
    const style = await createStyle(actor, { id: crypto.randomUUID(), brandId: 'b1', title: 'Warm Notes', instructions: 'Serif headings.' })
    if (!style.ok) throw new Error('style failed')

    // Seed a blank carousel + conversion so every tool receives realistic valid arguments.
    sqlite.exec(`
      INSERT INTO post (id, platform, platform_post_id, permalink, media_type) VALUES ('po_ai', 'tiktok', 'tt_ai', 'https://tiktok.com/ai', 'video');
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('vc_ai', 'b1', 'po_ai', 'u1', 'ready');
    `)

    const callRpc = async (id: number, name: string, args: Record<string, unknown>) => {
      const res = await handleMcpMessage(actor, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
      return (res as { result: { isError: boolean; structuredContent: Record<string, unknown> } }).result
    }
    const freeUsed = () =>
      Number((sqlite.prepare(`SELECT coalesce(sum(call_count), 0) AS n FROM agent_call_free_weekly_usage`).get() as { n: number }).n)

    // Blank create_carousel works and consumes 1 free weekly call.
    testEnv.GLENDY_AGENT_ENABLED = 'false'
    const blank = await callRpc(1, 'create_carousel', { brandId: 'b1', title: 'External Agent Deck' })
    expect(blank.isError).toBe(false)
    const carouselId = (blank.structuredContent.carousel as { id: string }).id
    expect(freeUsed()).toBe(1)

    const blockedCases: Array<[string, Record<string, unknown>]> = [
      ['generate_carousel', { conversionId: 'vc_ai' }],
      ['retry_carousel', { carouselId }],
      ['draft_caption', { carouselId }],
      ['remove_captions', { carouselId, slideId: 'sl_1', layerId: 'ly_1' }],
      ['create_carousel', { brandId: 'b1', styleId: style.style.id, topic: '5 habits' }],
    ]

    for (const [billing, agent] of [
      ['false', 'false'],
      ['true', 'false'],
      ['true', 'true'],
    ] as const) {
      testEnv.BILLING_ENABLED = billing
      testEnv.GLENDY_AGENT_ENABLED = agent
      let id = 10
      for (const [toolName, args] of blockedCases) {
        const res = await callRpc(id++, toolName, args)
        expect(res.isError, `${toolName} (${billing}/${agent})`).toBe(true)
        expect(res.structuredContent, `${toolName} (${billing}/${agent})`).toMatchObject({
          ok: false,
          error: 'hosted_ai_disabled',
          tool: toolName,
          message: expect.any(String),
        })
      }
    }

    // Zero additional free calls were spent and zero extra carousels or asks were created.
    expect(freeUsed()).toBe(1)
    expect((sqlite.prepare(`SELECT count(*) AS n FROM carousel`).get() as { n: number }).n).toBe(1)
    expect((sqlite.prepare(`SELECT count(*) AS n FROM carousel_ask`).get() as { n: number }).n).toBe(0)

    // With GLENDY_AGENT_ENABLED true and billing off, styled create_carousel and pure-AI tools are no longer blocked by hosted_ai_disabled.
    testEnv.GLENDY_AGENT_ENABLED = 'true'
    testEnv.BILLING_ENABLED = 'false'
    const startedAsks: string[] = []
    testEnv.CAROUSEL_ASK = {
      get: async () => ({ status: async () => ({ status: 'running' }) }),
      create: async ({ id }: { id: string }) => void startedAsks.push(id),
    }

    const styledEnabled = await callRpc(100, 'create_carousel', { brandId: 'b1', styleId: style.style.id, topic: 'Enabled' })
    expect(styledEnabled.isError).toBe(false)
    expect(startedAsks).toHaveLength(1)

    // Pure-AI tool passes the gate when enabled (returns underlying domain error for missing layer, not hosted_ai_disabled).
    const removeEnabled = await callRpc(101, 'remove_captions', { carouselId, slideId: 'sl_missing', layerId: 'ly_missing' })
    expect(removeEnabled.structuredContent.error).not.toBe('hosted_ai_disabled')
  })
})

describe('brand kit and styled create_carousel tools', () => {
  const run = async (who: Awaited<ReturnType<typeof issueGrant>>['actor'], name: string, args: Record<string, unknown>) => {
    const r = await executeMcpTool(who, name, args)
    if (r.kind !== 'result') throw new Error('unknown tool')
    return r
  }

  it('is on both surfaces, reads and replaces the kit by carouselId or brandId, shows it in get_carousel, and keeps it private', async () => {
    expect(listMcpTools().map((t) => t.name)).toEqual(expect.arrayContaining(['get_brand_kit', 'update_brand_kit']))
    expect(CHAT_TOOLS.map((t) => t.name)).toEqual(expect.arrayContaining(['get_brand_kit', 'update_brand_kit']))
    const chatKit = CHAT_TOOLS.find((t) => t.name === 'update_brand_kit')
    expect(Object.keys((chatKit?.inputSchema as { properties: object }).properties).sort()).toEqual(['colors', 'fonts'])

    const { actor } = await issueGrant('u1')
    const { actor: other } = await issueGrant('u2')
    const created = await run(actor, 'create_carousel', {})
    const carouselId = (created.result.carousel as { id: string }).id

    expect((await run(actor, 'get_brand_kit', { brandId: 'b1' })).result).toMatchObject({ ok: true, brandId: 'b1', colors: [], fonts: [] })
    const saved = await run(actor, 'update_brand_kit', { carouselId, colors: ['#548CFF', '#ffffff', '#548cff'], fonts: ['TikTok Sans'] })
    expect(saved.result).toMatchObject({ ok: true, brandId: 'b1', colors: ['#548cff', '#ffffff'], fonts: ['TikTok Sans'] })

    // A list you omit stays; a list you send replaces.
    expect((await run(actor, 'update_brand_kit', { brandId: 'b1', colors: ['#000000'] })).result).toMatchObject({ colors: ['#000000'], fonts: ['TikTok Sans'] })
    expect((await run(actor, 'get_brand_kit', { carouselId })).result).toMatchObject({ colors: ['#000000'], fonts: ['TikTok Sans'] })
    expect((await run(actor, 'get_carousel', { carouselId })).result.brandKit).toEqual({ colors: ['#000000'], fonts: ['TikTok Sans'] })

    expect((await run(actor, 'get_brand_kit', {})).result).toMatchObject({ ok: true, brandId: 'b1' })
    expect((await run(actor, 'get_brand_kit', { carouselId, brandId: 'b1' })).result).toEqual({ ok: false, error: 'invalid_input', issues: [{ path: 'brandId', message: 'Give carouselId or brandId, not both.', received: '"b1"', expected: 'omitted when carouselId is given' }] })
    expect((await run(actor, 'update_brand_kit', { brandId: 'b1', colors: ['red'] })).result).toMatchObject({ ok: false, error: 'invalid_input', issues: [{ path: 'colors.0', received: '"red"' }] })

    for (const [name, args] of [['get_brand_kit', {}], ['update_brand_kit', { colors: ['#111111'] }]] as const) {
      expect((await run(other, name, { ...args, brandId: 'b1' })).result).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
      expect((await run(other, name, { ...args, carouselId })).result).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    }
    expect((await run(actor, 'get_brand_kit', { brandId: 'b1' })).result).toMatchObject({ colors: ['#000000'] })
  })

  it('create_carousel with styleId starts a styled carousel and Glendy ask, at model cost; without, it is free', async () => {
    const started: string[] = []
    Object.assign(env, {
      GLENDY_AGENT_ENABLED: 'true',
      CAROUSEL_ASK: { get: async () => ({ status: async () => ({ status: 'running' }) }), create: async ({ id }: { id: string }) => void started.push(id) },
    })
    const { actor } = await issueGrant('u1')
    const { actor: other } = await issueGrant('u2')
    const style = await createStyle(actor, { id: crypto.randomUUID(), brandId: 'b1', title: 'Warm Notes', instructions: 'Warm paper with serif headings.' })
    if (!style.ok) throw new Error('style failed')

    const plain = await run(actor, 'create_carousel', {})
    expect(plain.cost).toBe('free')
    expect(started).toEqual([])

    const styled = await run(actor, 'create_carousel', { styleId: style.style.id, topic: '5 habits' })
    expect(styled.cost).toBe('model')
    expect(styled.result).toMatchObject({ ok: true, askId: expect.any(String), carousel: { title: '5 habits', status: 'draft' } })
    expect(started).toEqual([styled.result.askId])

    expect((await run(other, 'create_carousel', { styleId: style.style.id })).result).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(started).toHaveLength(1)
  })
})

describe('style editing tools', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const run = async (who: Awaited<ReturnType<typeof issueGrant>>['actor'], name: string, args: Record<string, unknown>) => {
    const r = await executeMcpTool(who, name, args)
    if (r.kind !== 'result') throw new Error('unknown tool')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the test reads nested result fields freely
    return r.result as Record<string, any>
  }

  it("creates a style, fills and empties it the way the style screen does, and keeps it from another account", async () => {
    Object.assign(env, { EXPORT: { create: async () => undefined } })
    const { actor } = await issueGrant('u1')
    const { actor: other } = await issueGrant('u2')
    const batchId = crypto.randomUUID()
    const created = await run(actor, 'create_style', { batchId, title: 'YATB', instructions: 'Bold.' })
    expect(created).toMatchObject({ ok: true, created: true, style: { id: batchId, brandId: 'b1', title: 'YATB', instructions: 'Bold.' } })
    expect(await run(actor, 'create_style', { batchId, title: 'Again' })).toMatchObject({ ok: true, created: false, style: { title: 'YATB' } })
    const styleId = batchId

    // An inspiration carousel the creator linked earlier, and a finished carousel made in Glendy.
    sqlite.exec(`
      INSERT INTO post (id, platform, platform_post_id, permalink, media_type) VALUES ('p9', 'tiktok', 't9', 'https://www.tiktok.com/@x/photo/t9', 'carousel');
      INSERT INTO carousel_style_post (style_id, post_id, added_by_user_id, created_at) VALUES ('${styleId}', 'p9', 'u1', 1);
    `)
    const carouselId = (await run(actor, 'create_carousel', { title: 'Finished' })).carousel.id as string
    const uploadId = (await run(actor, 'upload_media', { dataBase64: png, fileName: 'ref.png' })).uploadId as string

    const filled = await run(actor, 'update_style', {
      styleId,
      instructions: 'Bold, with yellow headings.',
      addUploadIds: [uploadId, uploadId, 'as_gone'],
      addInspirationUrls: ['https://example.com/not-a-post'],
      removeInspirationPostIds: ['p9'],
      addCarousels: [{ carouselId, slides: [1] }, { carouselId: 'c_gone' }],
    })
    expect(filled).toMatchObject({ ok: true, style: { title: 'YATB', instructions: 'Bold, with yellow headings.', inspirationCarousels: [] } })
    expect(filled.style.images).toHaveLength(1)
    const styleFiles = () => [...bucket.keys()].filter((key) => key.startsWith(`brands/b1/styles/${styleId}/`))
    expect(styleFiles()).toHaveLength(1)
    expect(filled.failed).toEqual([
      { field: 'addUploadIds', id: 'as_gone', error: 'not_found' },
      { field: 'addInspirationUrls', id: 'https://example.com/not-a-post', error: 'unsupported_url' },
      { field: 'addCarousels', id: 'c_gone', error: 'not_found' },
    ])
    const links = () => sqlite.prepare(`SELECT carousel_id AS id, slide_ordinals AS slides FROM carousel_style_carousel WHERE style_id = ?`).all(styleId)
    expect(links()).toEqual([{ id: carouselId, slides: null }])

    // Another account can neither read nor change nor delete it.
    expect(await run(other, 'update_style', { styleId, title: 'Mine' })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(await run(other, 'delete_style', { styleId })).toEqual({ ok: true })
    expect(await run(other, 'create_style', { batchId, brandId: 'b2' })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })

    // A second image, a reorder, and a bad reorder that is reported and changes nothing.
    sqlite.exec(`INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height, created_at) VALUES ('im2', '${styleId}', 1, 'k/im2', 'b.png', 'image/png', 1, 1, 1, 1)`)
    const first = filled.style.images[0].id as string
    expect((await run(actor, 'update_style', { styleId, imageOrder: ['im2', first] })).style.images.map((i: { id: string }) => i.id)).toEqual(['im2', first])
    expect((await run(actor, 'update_style', { styleId, imageOrder: ['im2'] })).failed).toEqual([{ field: 'imageOrder', id: null, error: 'invalid_order' }])
    expect(await run(actor, 'update_style', { styleId, title: 'x'.repeat(61) })).toEqual({ ok: false, error: 'too_long' })

    const emptied = await run(actor, 'update_style', { styleId, removeImageIds: ['im2', first, 'im_gone'], removeCarouselIds: [carouselId] })
    expect(emptied).toMatchObject({ ok: true, failed: [], style: { images: [], madeCarousels: [] } })
    expect(links()).toEqual([])
    expect(styleFiles()).toEqual([])
    expect(sqlite.prepare(`SELECT id FROM carousel WHERE id = ?`).all(carouselId)).toHaveLength(1)

    expect(await run(actor, 'delete_style', { styleId })).toEqual({ ok: true })
    expect(await run(actor, 'delete_style', { styleId })).toEqual({ ok: true })
    expect(await run(actor, 'get_style', { styleId })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(await run(actor, 'update_style', { styleId, title: 'Back' })).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
  })

  it("adds Glendy's starter styles once", async () => {
    const { actor } = await issueGrant('u1')
    const added = await run(actor, 'create_starter_styles', {})
    expect(added).toMatchObject({ ok: true })
    expect(added.styleIds.length).toBeGreaterThan(0)
    expect(await run(actor, 'create_starter_styles', {})).toEqual({ ok: true, styleIds: [] })
  })
})

describe('sync_posts tool', () => {
  it('is MCP-only, and refreshes through the same operation as the /posts button', async () => {
    expect(MCP_ONLY_TOOLS.map((t) => t.tool.name)).toContain('sync_posts')
    expect(listMcpTools().map((t) => t.name)).toContain('sync_posts')
    expect(CHAT_TOOLS.map((t) => t.name)).not.toContain('sync_posts')

    const batches: { id: string }[][] = []
    Object.assign(env, {
      ACCOUNT_SYNC: {
        createBatch: async ({ instances }: { instances: { id: string }[] }) => (batches.push(instances), { created: [], errors: [] }),
      },
    })
    sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('t1', 'tiktok', 'union-t1', 'ada');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('ct', 'b1', 't1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u1', 0);
    `)
    const { actor } = await issueGrant('u1')
    const { actor: other } = await issueGrant('u2')
    const run = async (who: typeof actor, args: Record<string, unknown>) => {
      const r = await executeMcpTool(who, 'sync_posts', args)
      if (r.kind !== 'result') throw new Error('unknown tool')
      return r
    }

    const started = await run(actor, {})
    expect(started.cost).toBe('free')
    expect(started.result).toMatchObject({ ok: true, accounts: [{ accountId: 't1', outcome: 'started' }] })
    expect(batches).toHaveLength(1)
    expect((await run(other, { brandId: 'b1' })).result).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
    expect(batches).toHaveLength(1)

    expect(MCP_ONLY_TOOLS.map((t) => t.tool.name)).toContain('list_post_syncs')
    expect(listMcpTools().map((t) => t.name)).toContain('list_post_syncs')
    expect(CHAT_TOOLS.map((t) => t.name)).not.toContain('list_post_syncs')
    const syncIds = (started.result as { accounts: { syncId: string }[] }).accounts.map((a) => a.syncId)
    const poll = async (who: typeof actor) => {
      const r = await executeMcpTool(who, 'list_post_syncs', { syncIds })
      if (r.kind !== 'result') throw new Error('unknown tool')
      return r
    }
    expect(batches[0]!.map((i) => i.id)).toEqual(syncIds)
    const polled = await poll(actor)
    expect(polled.cost).toBe('free')
    expect(polled.result).toMatchObject({ ok: true, syncs: [{ syncId: syncIds[0], accountId: 't1', status: 'running', trigger: 'refresh', error: null }] })
    // The Workflow ends the ledger row; the poll reads it back from the ledger.
    sqlite.exec(`UPDATE account_sync SET status = 'failed', error = 'auth_invalid', finished_at = 1 WHERE id = '${syncIds[0]}'`)
    expect((await poll(actor)).result).toMatchObject({ syncs: [{ status: 'failed', error: 'auth_invalid' }] })
    expect((await poll(other)).result).toEqual({ ok: true, syncs: [] })
  })
})

describe('convert_post tool', () => {
  it('works with hosted AI off: starts the video and answers with the board and its url, the same ones on a retry', async () => {
    const started: string[] = []
    Object.assign(env, {
      BILLING_ENABLED: 'true',
      CONVERT: {
        create: async ({ id }: { id: string }) => {
          if (started.includes(id)) throw new Error('instance.already_exists')
          started.push(id)
        },
      },
    })
    sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('t1', 'tiktok', 'union-t1', 'ada');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('ct', 'b1', 't1', 'tiktok', 'active', 'video.list', 'u1', 0);
      INSERT INTO post (id, platform, platform_post_id, social_account_id, permalink, media_type, duration_ms, caption)
        VALUES ('p1', 'tiktok', 'tt1', 't1', 'https://tiktok.com/1', 'video', 17000, 'One idea');
    `)
    const { actor } = await issueGrant('u1')
    const { actor: other } = await issueGrant('u2')
    const run = async (who: typeof actor, name: string, args: Record<string, unknown>) => {
      const r = await executeMcpTool(who, name, args)
      if (r.kind !== 'result') throw new Error('unknown tool')
      return r
    }
    const requestId = '6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f'
    const first = await run(actor, 'convert_post', { brandId: 'b1', postId: 'p1', requestId })
    const { conversionId } = first.result as { conversionId: string }
    expect(first).toMatchObject({ cost: 'free', isError: false })
    expect(first.result).toEqual({ ok: true, conversionId, carouselId: requestId, url: `http://localhost:3000/carousels/${conversionId}/${requestId}`, videoStatus: 'queued' })
    expect((await run(actor, 'convert_post', { brandId: 'b1', postId: 'p1', requestId })).result).toEqual(first.result)
    expect(started).toEqual([`${conversionId}-1`])
    // The board is the agent's to design on while the video is still being prepared.
    expect((await run(actor, 'get_carousel', { carouselId: requestId })).result).toMatchObject({ status: 'draft', videoStatus: 'queued', url: (first.result as { url: string }).url })
    expect(sqlite.prepare('SELECT actor_via FROM carousel_revision').all()).toEqual([{ actor_via: 'mcp' }])
    expect((await run(other, 'convert_post', { brandId: 'b1', postId: 'p1' })).result).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) })
  })
})

const listedNames = async (actor: Awaited<ReturnType<typeof issueGrant>>['actor']) => {
  const res = await handleMcpMessage(actor, { jsonrpc: '2.0', id: 1, method: 'tools/list' })
  return (res as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name)
}
const callTool = (actor: Awaited<ReturnType<typeof issueGrant>>['actor'], name: string, args: Record<string, unknown>) =>
  handleMcpMessage(actor, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } })

describe('slide comment MCP tools', () => {
  it("shows whose turn it is, and tells an agent what to do about the creator's own message", async () => {
    const { actor } = await issueGrant('u1')
    const run = async (name: string, args: Record<string, unknown>) => ((await callTool(actor, name, args)) as { result: { structuredContent: Record<string, unknown> } }).result.structuredContent
    const carouselId = ((await run('create_carousel', {})).carousel as { id: string }).id
    const slideId = ((await run('get_carousel', { carouselId })).slides as { id: string }[])[0].id
    const commentId = crypto.randomUUID()
    const comment = { carouselId, commentId, slideId, x: 0.5, y: 0.25, text: 'Make it blue' }
    expect(await addSlideComment({ userId: 'u1' }, comment)).toMatchObject({ ok: true })

    expect(await run('list_slide_comments', { carouselId })).toMatchObject({ comments: [{ id: commentId, slideId, waiting: true }] })
    for (const [name, args] of [
      ['edit_slide_comment', { messageId: commentId, text: 'x' }],
      ['delete_slide_comment', { messageId: commentId }],
    ] as const) {
      expect(await run(name, { carouselId, ...args })).toEqual({ ok: false, error: 'not_yours', message: expect.stringContaining('reply_to_slide_comments') })
    }
    const reply = (id: string) => run('reply_to_slide_comments', { carouselId, replies: [{ commentId: id, messageId: crypto.randomUUID(), text: 'It is blue now.' }] })
    expect(await reply('gone')).toEqual({ ok: false, error: 'comment_not_found', commentIds: ['gone'], message: expect.stringContaining('list_slide_comments') })
    expect(await reply(commentId)).toMatchObject({ ok: true })
    expect(await run('list_slide_comments', { carouselId })).toMatchObject({ comments: [{ waiting: false }] })
  })
})

describe('comment auto-reply MCP tools', () => {
  const AUTO_REPLY_TOOLS = [
    'get_auto_replies',
    'list_auto_reply_activity',
    'list_auto_reply_posts',
    'get_auto_reply_rule',
    'create_auto_reply_rule',
    'update_auto_reply_rule',
    'set_auto_reply_rule_status',
    'delete_auto_reply_rule',
    'get_public_reply',
    'update_public_reply',
    'delete_public_reply',
  ]
  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('ig1', 'instagram', '17841400000000001', 'ada.studio');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('cig', 'b1', 'ig1', 'instagram', 'active', 'instagram_basic instagram_manage_comments instagram_manage_messages', 'u1', 0);
      INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, public_replies, status, created_by_user_id)
        VALUES ('rr1', 'b1', 'cig', 'all_posts', 'any_comment', '["Thanks!"]', 'active', 'u1');
    `)
  })

  it('hides every auto-reply tool from tools/list and answers Unknown tool on tools/call while the flag is off', async () => {
    const { actor } = await issueGrant('u1')
    const names = await listedNames(actor)
    expect(names).toContain('list_brands')
    for (const name of AUTO_REPLY_TOOLS) {
      expect(names).not.toContain(name)
      expect(await callTool(actor, name, { ruleId: 'rr1' })).toEqual({ jsonrpc: '2.0', id: 2, error: { code: -32602, message: `Unknown tool: ${name}` } })
    }
  })

  it('lists them and reaches the operations with COMMENT_AUTO_REPLY_ENABLED, scoped to the owner', async () => {
    ;(env as unknown as Record<string, unknown>).COMMENT_AUTO_REPLY_ENABLED = 'true'
    const { actor } = await issueGrant('u1')
    const { actor: other } = await issueGrant('u2')
    expect(await listedNames(actor)).toEqual(expect.arrayContaining(AUTO_REPLY_TOOLS))

    const overview = await callTool(actor, 'get_auto_replies', {})
    expect(overview).toMatchObject({ result: { isError: false, structuredContent: { ok: true, brand: { id: 'b1' }, accounts: [{ connectionId: 'cig', rules: [{ id: 'rr1' }] }] } } })
    const rule = await callTool(actor, 'get_auto_reply_rule', { ruleId: 'rr1' })
    expect(rule).toMatchObject({ result: { isError: false, structuredContent: { ok: true, rule: { id: 'rr1', target: 'all_posts', publicReplies: ['Thanks!'] } } } })
    expect(await callTool(other, 'get_auto_reply_rule', { ruleId: 'rr1' })).toMatchObject({ result: { isError: true, structuredContent: { ok: false, error: 'not_found' } } })

    // The create input stays a plain object schema at the top, with the rule's three targets spelled out.
    const res = await handleMcpMessage(actor, { jsonrpc: '2.0', id: 3, method: 'tools/list' })
    const create = (res as { result: { tools: { name: string; inputSchema: { type: string; properties: { rule: { oneOf: unknown[] } } } }[] } }).result.tools.find((t) => t.name === 'create_auto_reply_rule')
    expect(create?.inputSchema.type).toBe('object')
    expect(create?.inputSchema.properties.rule.oneOf).toHaveLength(3)
  })

  it("follows each user's PostHog flag", async () => {
    const evaluateFlags = vi.fn(async (id: string) => ({ getFlag: () => id === 'u1' }))
    getServerPostHog.mockReturnValue({ evaluateFlags })
    const { actor } = await issueGrant('u1')
    const { actor: other } = await issueGrant('u2')

    expect(await listedNames(actor)).toEqual(expect.arrayContaining(AUTO_REPLY_TOOLS))
    expect(await callTool(actor, 'get_auto_reply_rule', { ruleId: 'rr1' })).toMatchObject({ result: { isError: false, structuredContent: { ok: true } } })

    const otherNames = await listedNames(other)
    for (const name of AUTO_REPLY_TOOLS) expect(otherNames).not.toContain(name)
    expect(await callTool(other, 'get_auto_replies', {})).toMatchObject({ error: { message: 'Unknown tool: get_auto_replies' } })
  })
})

describe('video project MCP tools', () => {
  const VIDEO_TOOLS = [
    'create_video',
    'update_video',
    'list_videos',
    'get_video',
    'list_video_assets',
    'list_video_drafts',
    'request_video_asset_upload',
    'request_video_draft_upload',
    'request_video_file_upload',
    'finalize_video_upload',
    'get_video_file_url',
    'request_video_review',
    'delete_video_asset',
    'list_video_comments',
    'create_video_comment',
    'create_video_comment_reply',
    'set_video_comment_resolved',
    'delete_video_comment',
  ]

  it('exist only for a user with the video-editing flag, which opens no other flagged tool', async () => {
    getServerPostHog.mockReturnValue({ evaluateFlags: async (id: string) => ({ getFlag: (key: string) => id === 'u1' && key === 'video-editing' }) })
    const { actor } = await issueGrant('u1')
    const { actor: other } = await issueGrant('u2')
    const [mine, theirs] = [await listedNames(actor), await listedNames(other)]
    expect(mine.filter((name) => !theirs.includes(name)).sort()).toEqual([...VIDEO_TOOLS].sort())
    expect(mine).not.toContain('get_auto_replies')
    for (const name of VIDEO_TOOLS) expect(await callTool(other, name, {})).toMatchObject({ error: { code: -32602, message: `Unknown tool: ${name}` } })
  })

  it('run the operations for the owner, with the page url, and tell another user where ids come from', async () => {
    ;(env as unknown as Record<string, unknown>).VIDEO_EDITING_ENABLED = 'true'
    const { actor } = await issueGrant('u1')
    const { actor: other } = await issueGrant('u2')
    const run = async (name: string, args: Record<string, unknown>, who = actor) => ((await callTool(who, name, args)) as { result: { structuredContent: Record<string, unknown> } }).result.structuredContent

    const { video } = (await run('create_video', { title: 'Launch day' })) as { video: { id: string; url: string } }
    const videoId = video.id
    expect(video).toMatchObject({ brandId: 'b1', url: `http://localhost:3000/videos/${videoId}` })
    expect(await run('update_video', { videoId, description: 'Vlog' })).toMatchObject({ video: { title: 'Launch day', description: 'Vlog', url: video.url } })
    expect(await run('list_videos', {})).toMatchObject({ videos: [{ id: videoId, url: video.url, latestDraft: null, assetCount: 0 }] })
    expect(await run('get_video', { videoId })).toMatchObject({ video: { id: videoId, url: video.url }, assets: [], drafts: [] })
    expect(await run('list_video_assets', { videoId })).toEqual({ ok: true, assets: [] })
    expect(await run('list_video_drafts', { videoId })).toEqual({ ok: true, drafts: [] })
    for (const [name, args] of [
      ['get_video', { videoId }],
      ['request_video_draft_upload', { videoId, fileName: 'a.mp4', contentType: 'video/mp4', sizeBytes: 1 }],
      ['finalize_video_upload', { type: 'draft', fileId: 'x' }],
      ['delete_video_asset', { assetId: 'x' }],
      ['list_video_comments', { videoId }],
      ['create_video_comment', { draftId: 'x', body: 'Hi' }],
      ['set_video_comment_resolved', { commentId: 'x', resolved: true }],
    ] as const) {
      expect(await run(name, args, other)).toEqual({ ok: false, error: 'not_found', message: expect.stringContaining('list_videos') })
    }
  })
})
