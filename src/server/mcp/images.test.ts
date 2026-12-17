import { Buffer } from 'node:buffer'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { migratedDrizzle } from '#/server/db/test-db'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
vi.mock('#/server/carousel/processor', () => ({
  processorFetch: () => Promise.reject(new Error('the container is not used here')),
}))

import type { McpContent } from './protocol'

const { approveAuthorization, authenticateOAuthToken, exchangeOAuthToken, registerOAuthClient } = await import('./oauth')
const { handleMcpMessage, imageContent, withContent } = await import('./protocol')
const { listMcpTools } = await import('./tools')
const { STYLE_PAGE_BYTES } = await import('#/server/styles/styles')

const bucket = new Map<string, { bytes: Uint8Array<ArrayBuffer>; contentType?: string }>()
const r2Reads: string[] = []

async function issueGrant(userId: string) {
  const reg = await registerOAuthClient({ client_name: 'Image Test Agent', redirect_uris: ['http://127.0.0.1:9999/cb'] })
  if (!reg.ok) throw new Error('register failed')
  const verifier = `image_test_pkce_verifier_${userId}_1234567890_abcdef`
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
  return actor
}

type ToolCallResult = {
  content: McpContent[]
  structuredContent: Record<string, unknown>
  isError: boolean
}

async function callTool(actor: Awaited<ReturnType<typeof issueGrant>>, name: string, args: Record<string, unknown>): Promise<ToolCallResult> {
  const res = await handleMcpMessage(actor, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  expect(res && 'result' in res).toBe(true)
  return (res as { result: ToolCallResult }).result
}

const bytesOf = (label: string) => new TextEncoder().encode(label)
const transformedOf = (label: string) => new Uint8Array([...bytesOf(label)].reverse())

beforeEach(() => {
  bucket.clear()
  r2Reads.length = 0
  ;({ sqlite, db: mockDb } = migratedDrizzle())

  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BETTER_AUTH_URL = 'http://localhost:3000'
  testEnv.BILLING_ENABLED = 'false'
  testEnv.MCP_LIMITER = undefined
  testEnv.AUTH_LIMITER = undefined
  testEnv.MEDIA = {
    get: async (key: string) => {
      r2Reads.push(key)
      const entry = bucket.get(key)
      if (!entry) return null
      return {
        size: entry.bytes.byteLength,
        httpMetadata: entry.contentType ? { contentType: entry.contentType } : {},
        body: new Blob([entry.bytes]).stream(),
        arrayBuffer: async () => entry.bytes.buffer.slice(entry.bytes.byteOffset, entry.bytes.byteOffset + entry.bytes.byteLength),
      }
    },
  }
  testEnv.IMAGES = {
    input: (stream: ReadableStream<Uint8Array>) => ({
      transform: () => ({
        output: async () => {
          const reversed = new Uint8Array(await new Response(stream).arrayBuffer()).reverse()
          return { response: () => new Response(reversed) }
        },
      }),
    }),
  }

  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Ada', 'ada@example.com', 1),
      ('u2', 'Ben', 'ben@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES
      ('b1', 'u1', 'Ada Studio'),
      ('b1b', 'u1', 'Ada Second Brand'),
      ('b2', 'u2', 'Ben Studio');
  `)
})

describe('MCP image content helpers & tool catalog', () => {
  it('encodes imageContent as base64 and keeps structuredContent free of binary data', () => {
    const block = imageContent({ bytes: new Uint8Array([0xff, 0xd8, 0xff]), mimeType: 'image/jpeg' })
    expect(block).toEqual({ type: 'image', data: '/9j/', mimeType: 'image/jpeg' })
    const rich = withContent({ ok: true, id: 'x' }, [block])
    expect(rich.result).toEqual({ ok: true, id: 'x' })
    expect(rich.content).toEqual([block])
  })

  it('registers get_upload, get_carousel_photo, get_style, and get_style_image with readOnlyHint', () => {
    const tools = listMcpTools()
    for (const name of ['get_upload', 'get_carousel_photo', 'get_style', 'get_style_image']) {
      const tool = tools.find((t) => t.name === name)
      expect(tool, `${name} should be listed`).toBeDefined()
      expect(tool?.annotations.readOnlyHint).toBe(true)
      expect(tool?.annotations.openWorldHint).toBe(false)
    }
  })
})

describe('MCP get_upload', () => {
  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, name, content_type, size_bytes, r2_key, thumbnail_r2_key, width, height)
      VALUES
        ('as_thumb', 'b1', 'u1', 'photo', 'upload', 'ready', 'orig.png', 'Product Hero', 'image/png', 100, 'brands/b1/library/as_thumb', 'brands/b1/library/as_thumb.small.webp', 2000, 1500),
        ('as_orig', 'b1', 'u1', 'photo', 'upload', 'ready', 'raw.jpg', NULL, 'image/jpeg', 50, 'brands/b1/library/as_orig', NULL, 800, 600),
        ('as_pending', 'b1', 'u1', 'photo', 'upload', 'uploading', 'wip.png', NULL, 'image/png', 10, 'brands/b1/library/as_pending', NULL, 100, 100);
      INSERT INTO brand_asset_analysis (asset_id, status, description, tags)
      VALUES ('as_thumb', 'ready', 'Bright studio bottle shot', '["product","studio"]');
    `)
    bucket.set('brands/b1/library/as_thumb', { bytes: bytesOf('thumb-original'), contentType: 'image/png' })
    bucket.set('brands/b1/library/as_thumb.small.webp', { bytes: bytesOf('thumb-small'), contentType: 'image/webp' })
    bucket.set('brands/b1/library/as_orig', { bytes: bytesOf('orig-only'), contentType: 'image/jpeg' })
  })

  it('returns metadata JSON plus a resized MCP image block using thumbnail when available', async () => {
    const u1 = await issueGrant('u1')
    const res = await callTool(u1, 'get_upload', { uploadId: 'as_thumb' })

    expect(res.isError).toBe(false)
    expect(res.structuredContent).toEqual({
      ok: true,
      upload: {
        id: 'as_thumb',
        brandId: 'b1',
        kind: 'photo',
        name: 'Product Hero',
        fileName: 'orig.png',
        contentType: 'image/png',
        sizeBytes: 100,
        createdAt: expect.any(Date),
        width: 2000,
        height: 1500,
        description: 'Bright studio bottle shot',
        tags: ['product', 'studio'],
        colors: null,
        visibleText: null,
        carousels: [],
      },
    })
    expect(res.content).toHaveLength(2)
    expect(res.content[0]).toEqual({ type: 'text', text: JSON.stringify(res.structuredContent) })
    expect(res.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from(transformedOf('thumb-small')).toString('base64'),
    })
    expect(r2Reads).toEqual(['brands/b1/library/as_thumb.small.webp'])
  })

  it('falls back to original R2 key when thumbnail is not stored yet', async () => {
    const u1 = await issueGrant('u1')
    const res = await callTool(u1, 'get_upload', { uploadId: 'as_orig', brandId: 'b1' })
    expect(res.isError).toBe(false)
    expect(res.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from(transformedOf('orig-only')).toString('base64'),
    })
  })

  it('enforces per-user, per-brand, and ready-status authorization with zero R2 reads on rejection', async () => {
    const u1 = await issueGrant('u1')
    const u2 = await issueGrant('u2')

    // Other user cannot read u1's upload (without or with brandId).
    const crossUser = await callTool(u2, 'get_upload', { uploadId: 'as_thumb' })
    expect(crossUser.isError).toBe(true)
    expect(crossUser.structuredContent).toEqual({ ok: false, error: 'not_found' })
    expect(crossUser.content).toHaveLength(1)

    const crossUserWithBrand = await callTool(u2, 'get_upload', { uploadId: 'as_thumb', brandId: 'b1' })
    expect(crossUserWithBrand.isError).toBe(true)
    expect(crossUserWithBrand.structuredContent).toEqual({ ok: false, error: 'not_found' })

    // Same user passing wrong brandId cannot read b1's upload.
    const wrongBrand = await callTool(u1, 'get_upload', { uploadId: 'as_thumb', brandId: 'b1b' })
    expect(wrongBrand.isError).toBe(true)
    expect(wrongBrand.structuredContent).toEqual({ ok: false, error: 'not_found' })

    // Non-ready upload is rejected.
    const pending = await callTool(u1, 'get_upload', { uploadId: 'as_pending' })
    expect(pending.isError).toBe(true)
    expect(pending.structuredContent).toEqual({ ok: false, error: 'not_found' })

    expect(r2Reads).toEqual([])
  })
})

describe('MCP get_carousel_photo', () => {
  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO post (id, platform, platform_post_id, permalink, media_type, process_status) VALUES
        ('po_1', 'tiktok', 'tk_1', 'https://tiktok.com/@a/video/1', 'video', 'ready'),
        ('po_2', 'tiktok', 'tk_2', 'https://tiktok.com/@b/video/2', 'video', 'ready');
      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES
        ('cv_1', 'b1', 'po_1', 'u1', 'ready'),
        ('cv_2', 'b2', 'po_2', 'u2', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title, revision) VALUES
        ('cr_1', 'cv_1', 'b1', 'u1', 'draft', 'Ada Deck', 1),
        ('cr_2', 'cv_2', 'b2', 'u2', 'draft', 'Ben Deck', 1);
      INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, name, content_type, size_bytes, r2_key)
      VALUES ('as_1', 'b1', 'u1', 'photo', 'upload', 'ready', 'pic.png', 'Coffee Mug', 'image/png', 10, 'brands/b1/library/as_1');
      INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, time_ms, asset_id, r2_key, width, height) VALUES
        ('ph_frame', 'cv_1', 'b1', 'frame', 2400, NULL, 'brands/b1/conversions/cv_1/photos/ph_frame.jpg', 1080, 1920),
        ('ph_lib', 'cv_1', 'b1', 'library', NULL, 'as_1', 'brands/b1/conversions/cv_1/photos/ph_lib.jpg', 800, 800);
    `)
    bucket.set('brands/b1/conversions/cv_1/photos/ph_frame.jpg', { bytes: bytesOf('frame-2400'), contentType: 'image/jpeg' })
    bucket.set('brands/b1/conversions/cv_1/photos/ph_lib.jpg', { bytes: bytesOf('imported-png-bytes'), contentType: 'image/png' })
  })

  it('fetches video frames and imported upload copies by carouselId or conversionId', async () => {
    const u1 = await issueGrant('u1')

    const frame = await callTool(u1, 'get_carousel_photo', { carouselId: 'cr_1', photoId: 'ph_frame' })
    expect(frame.isError).toBe(false)
    expect(frame.structuredContent).toEqual({
      ok: true,
      photo: { photoId: 'ph_frame', conversionId: 'cv_1', carouselId: 'cr_1', timeMs: 2400, name: null, width: 1080, height: 1920 },
    })
    expect(frame.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from(transformedOf('frame-2400')).toString('base64'),
    })

    const imported = await callTool(u1, 'get_carousel_photo', { conversionId: 'cv_1', photoId: 'ph_lib' })
    expect(imported.isError).toBe(false)
    expect(imported.structuredContent).toEqual({
      ok: true,
      photo: { photoId: 'ph_lib', conversionId: 'cv_1', carouselId: null, timeMs: null, name: 'Coffee Mug', width: 800, height: 800 },
    })
    expect(imported.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from(transformedOf('imported-png-bytes')).toString('base64'),
    })
  })

  it('rejects missing scope, mismatched carousel/conversion, and cross-user access with zero R2 reads', async () => {
    const u1 = await issueGrant('u1')
    const u2 = await issueGrant('u2')

    const missingScope = await callTool(u1, 'get_carousel_photo', { photoId: 'ph_frame' })
    expect(missingScope.isError).toBe(true)
    expect(missingScope.structuredContent.error).toBe('invalid_input')

    const mismatch = await callTool(u1, 'get_carousel_photo', { carouselId: 'cr_1', conversionId: 'cv_2', photoId: 'ph_frame' })
    expect(mismatch.isError).toBe(true)
    expect(mismatch.structuredContent).toEqual({ ok: false, error: 'not_found' })

    const crossUserCarousel = await callTool(u2, 'get_carousel_photo', { carouselId: 'cr_1', photoId: 'ph_frame' })
    expect(crossUserCarousel.isError).toBe(true)
    expect(crossUserCarousel.structuredContent).toEqual({ ok: false, error: 'not_found' })

    const crossPaired = await callTool(u2, 'get_carousel_photo', { carouselId: 'cr_2', photoId: 'ph_frame' })
    expect(crossPaired.isError).toBe(true)
    expect(crossPaired.structuredContent).toEqual({ ok: false, error: 'not_found' })

    const crossUserConv = await callTool(u2, 'get_carousel_photo', { conversionId: 'cv_1', photoId: 'ph_frame' })
    expect(crossUserConv.isError).toBe(true)
    expect(crossUserConv.structuredContent).toEqual({ ok: false, error: 'not_found' })

    expect(r2Reads).toEqual([])
  })
})

describe('MCP get_style & get_style_image', () => {
  beforeEach(() => {
    sqlite.exec(`
      INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES
        ('st_1', 'b1', 'u1', 'Editorial', 'Bold serif headlines');
      INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height) VALUES
        ('si_up', 'st_1', 0, 'brands/b1/styles/st_1/si_up', 'ref.png', 'image/png', 100, 1080, 1350),
        ('si_starter', 'st_1', 1, 'asset:/starter-styles/bold-editorial/01.jpg', '01.jpg', 'image/jpeg', 100, 1080, 1350);

      INSERT INTO post (id, platform, platform_post_id, permalink, media_type, process_status) VALUES
        ('po_inspo', 'instagram', 'ig_1', 'https://instagram.com/p/1', 'carousel', 'ready'),
        ('po_made', 'tiktok', 'tk_made', 'https://tiktok.com/@a/video/made', 'video', 'ready');
      INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source) VALUES
        ('pa_slide', 'po_inspo', 'image', 0, 'posts/po_inspo/slide-0.jpg', 'image/jpeg', 100, 'apify'),
        ('pa_video', 'po_inspo', 'video', 0, 'posts/po_inspo/video.mp4', 'video/mp4', 100, 'apify');
      INSERT INTO carousel_style_post (style_id, post_id, added_by_user_id) VALUES ('st_1', 'po_inspo', 'u1');

      INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('cv_made', 'b1', 'po_made', 'u1', 'ready');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title, revision) VALUES
        ('cr_made', 'cv_made', 'b1', 'u1', 'draft', 'Made Deck', 2);
      INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES
        ('ex_made', 'cr_made', 2, '4:5', 'ready');
      INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES
        ('ex_made', 0, 'brands/b1/exports/ex_made/00.jpg', 1080, 1350),
        ('ex_made', 1, 'brands/b1/exports/ex_made/01.jpg', 1080, 1350);
      INSERT INTO carousel_style_carousel (style_id, carousel_id, slide_ordinals, added_by_user_id) VALUES
        ('st_1', 'cr_made', '[0]', 'u1');
    `)

    bucket.set('brands/b1/styles/st_1/si_up', { bytes: bytesOf('uploaded-style-ref'), contentType: 'image/png' })
    bucket.set('starter-styles/bold-editorial/01.jpg', { bytes: bytesOf('starter-style-ref'), contentType: 'image/jpeg' })
    bucket.set('posts/po_inspo/slide-0.jpg', { bytes: bytesOf('inspo-slide-ref'), contentType: 'image/jpeg' })
    bucket.set('brands/b1/exports/ex_made/00.jpg', { bytes: bytesOf('made-slide-0'), contentType: 'image/jpeg' })
    bucket.set('brands/b1/exports/ex_made/01.jpg', { bytes: bytesOf('made-slide-1'), contentType: 'image/jpeg' })
  })

  it('returns all style reference images inline on get_style (uploaded, starter, made, inspiration)', async () => {
    const u1 = await issueGrant('u1')
    const res = await callTool(u1, 'get_style', { styleId: 'st_1' })

    expect(res.isError).toBe(false)
    expect(res.structuredContent).toMatchObject({
      references: [
        { kind: 'image', imageId: 'si_up', shown: true },
        { kind: 'image', imageId: 'si_starter', shown: true },
        { kind: 'made', ordinal: 0, shown: true },
        { kind: 'inspiration', assetId: 'pa_slide', shown: true },
      ],
      referenceCount: 4,
      nextCursor: null,
    })
    expect(res.content).toHaveLength(5)
    expect(res.content[0].type).toBe('text')

    const decoded = res.content.slice(1).map((block) => {
      expect(block.type).toBe('image')
      return new TextDecoder().decode(new Uint8Array(Buffer.from((block as { data: string }).data, 'base64')).reverse())
    })
    expect(decoded).toEqual(['uploaded-style-ref', 'starter-style-ref', 'made-slide-0', 'inspo-slide-ref'])
  })

  describe('get_style paging', () => {
    /** A style with `n` uploaded references of `size` bytes each. */
    const manyStyle = (n: number, size = 10) => {
      sqlite.exec(`INSERT INTO carousel_style (id, brand_id, created_by_user_id, title, instructions) VALUES ('st_many', 'b1', 'u1', 'Many', '');`)
      for (let i = 0; i < n; i++) {
        const id = `si_many_${i}`
        const key = `brands/b1/styles/st_many/${id}`
        sqlite
          .prepare(
            `INSERT INTO carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height) VALUES (?, 'st_many', ?, ?, ?, 'image/jpeg', 10, 100, 100)`,
          )
          .run(id, i, key, `${id}.jpg`)
        bucket.set(key, { bytes: new Uint8Array(size).fill(i), contentType: 'image/jpeg' })
      }
    }
    const imageIds = (res: ToolCallResult) => (res.structuredContent.references as { imageId: string }[]).map((r) => r.imageId)

    it('returns every reference image when limit is omitted, past the 20 one upload can add', async () => {
      const u1 = await issueGrant('u1')
      manyStyle(23)
      const res = await callTool(u1, 'get_style', { styleId: 'st_many' })
      expect(res.isError).toBe(false)
      expect(res.structuredContent).toMatchObject({ referenceCount: 23, nextCursor: null })
      expect(res.content).toHaveLength(1 + 23)
    })

    it('returns a portion with limit, and the rest from nextCursor', async () => {
      const u1 = await issueGrant('u1')
      manyStyle(11)
      const first = await callTool(u1, 'get_style', { styleId: 'st_many', limit: 3 })
      expect(imageIds(first)).toEqual(['si_many_0', 'si_many_1', 'si_many_2'])
      expect(first.structuredContent).toMatchObject({ referenceCount: 11, nextCursor: '3' })
      expect(first.content).toHaveLength(1 + 3)
      const rest = await callTool(u1, 'get_style', { styleId: 'st_many', cursor: '3' })
      expect(imageIds(rest)).toEqual(Array.from({ length: 8 }, (_, i) => `si_many_${i + 3}`))
      expect(rest.structuredContent.nextCursor).toBeNull()
      expect((await callTool(u1, 'get_style', { styleId: 'st_many', cursor: 'nope' })).structuredContent).toEqual({ ok: false, error: 'bad_cursor' })
    })

    it('ends a page before its images pass STYLE_PAGE_BYTES, and says where the rest start', async () => {
      const u1 = await issueGrant('u1')
      const size = 500 * 1024
      manyStyle(5, size)
      const perPage = Math.floor(STYLE_PAGE_BYTES / size)
      const first = await callTool(u1, 'get_style', { styleId: 'st_many' })
      expect(first.content).toHaveLength(1 + perPage)
      expect(first.structuredContent.nextCursor).toBe(String(perPage))
      const rest = await callTool(u1, 'get_style', { styleId: 'st_many', cursor: String(perPage) })
      expect(rest.content).toHaveLength(1 + 5 - perPage)
      expect(rest.structuredContent.nextCursor).toBeNull()
    })
  })

  it('fetches individual style references via get_style_image for all three kinds', async () => {
    const u1 = await issueGrant('u1')

    const uploaded = await callTool(u1, 'get_style_image', { styleId: 'st_1', reference: { kind: 'image', imageId: 'si_up' } })
    expect(uploaded.isError).toBe(false)
    expect(uploaded.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from(transformedOf('uploaded-style-ref')).toString('base64'),
    })

    const starter = await callTool(u1, 'get_style_image', { styleId: 'st_1', reference: { kind: 'image', imageId: 'si_starter' } })
    expect(starter.isError).toBe(false)
    expect(starter.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from(transformedOf('starter-style-ref')).toString('base64'),
    })

    const inspo = await callTool(u1, 'get_style_image', { styleId: 'st_1', reference: { kind: 'inspiration', assetId: 'pa_slide' } })
    expect(inspo.isError).toBe(false)
    expect(inspo.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from(transformedOf('inspo-slide-ref')).toString('base64'),
    })

    const made = await callTool(u1, 'get_style_image', { styleId: 'st_1', reference: { kind: 'made', exportId: 'ex_made', ordinal: 0 } })
    expect(made.isError).toBe(false)
    expect(made.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/jpeg',
      data: Buffer.from(transformedOf('made-slide-0')).toString('base64'),
    })
  })

  it('rejects unselected made-carousel ordinals, video post_assets, and cross-user access with zero R2 reads', async () => {
    const u1 = await issueGrant('u1')
    const u2 = await issueGrant('u2')

    // Ordinal 1 is not in slide_ordinals '[0]'.
    const unselected = await callTool(u1, 'get_style_image', { styleId: 'st_1', reference: { kind: 'made', exportId: 'ex_made', ordinal: 1 } })
    expect(unselected.isError).toBe(true)
    expect(unselected.structuredContent).toEqual({ ok: false, error: 'not_found' })

    // Video asset in post_asset cannot be fetched as inspiration slide.
    const video = await callTool(u1, 'get_style_image', { styleId: 'st_1', reference: { kind: 'inspiration', assetId: 'pa_video' } })
    expect(video.isError).toBe(true)
    expect(video.structuredContent).toEqual({ ok: false, error: 'not_found' })

    // Cross-user isolation across get_style and all 3 get_style_image kinds.
    expect((await callTool(u2, 'get_style', { styleId: 'st_1' })).structuredContent).toEqual({ ok: false, error: 'not_found' })
    expect((await callTool(u2, 'get_style_image', { styleId: 'st_1', reference: { kind: 'image', imageId: 'si_up' } })).structuredContent).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect((await callTool(u2, 'get_style_image', { styleId: 'st_1', reference: { kind: 'inspiration', assetId: 'pa_slide' } })).structuredContent).toEqual({
      ok: false,
      error: 'not_found',
    })
    expect((await callTool(u2, 'get_style_image', { styleId: 'st_1', reference: { kind: 'made', exportId: 'ex_made', ordinal: 0 } })).structuredContent).toEqual({
      ok: false,
      error: 'not_found',
    })

    expect(r2Reads).toEqual([])
  })
})
