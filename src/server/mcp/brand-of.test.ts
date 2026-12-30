import { beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { migratedDrizzle } from '#/server/db/test-db'
import type { McpActor } from './oauth'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
vi.mock('#/server/carousel/processor', () => ({
  processorFetch: () => Promise.reject(new Error('not used')),
}))

const { executeMcpTool, MCP_TOOLS } = await import('./tools')
const { NOTIFICATION_TOOLS } = await import('./notification-tools')
const { BILLING_TOOLS, TEAM_TOOLS } = await import('./team-tools')
const {
  byBrandTarget,
  byCarouselId,
  byConversionId,
  byExportId,
  byListCarousels,
  byOptionalBrand,
  byGetPhoto,
  byPublishPostId,
  byReplyRuleId,
  byStyleId,
  byUploadId,
  byUploadIds,
  byPostSource,
  byUploadTokens,
  byVideoComment,
  byVideoFile,
  byVideoId,
  byVideoProjectId,
} = await import('./brand-of')

const ada: McpActor = { userId: 'u1', grantId: 'g1', via: 'mcp', runId: 'g1' }
const ben: McpActor = { userId: 'u2', grantId: 'g2', via: 'mcp', runId: 'g2' }

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('u1', 'Ada', 'ada@example.com', 1),
      ('u2', 'Ben', 'ben@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name, created_at) VALUES
      ('b1', 'u1', 'Ada One', 1000),
      ('b2', 'u1', 'Ada Two', 2000),
      ('b3', 'u2', 'Ben Brand', 3000);
    INSERT INTO post (id, platform, platform_post_id, permalink, media_type) VALUES
      ('po1', 'tiktok', 'tt1', 'https://tiktok.com/1', 'video');
    INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source) VALUES
      ('pa1', 'po1', 'video', 0, 'videos/1.mp4', 'video/mp4', 100, 'apify');
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES
      ('vc1', 'b2', 'po1', 'u1', 'ready');
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status) VALUES
      ('car1', 'vc1', 'b2', 'u1', 'draft');
    INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES
      ('ex1', 'car1', 1, '4:5', 'ready');
    INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, r2_key, width, height) VALUES
      ('ph_1', 'vc1', 'b2', 'frame', 'photos/1.jpg', 1080, 1350);
    INSERT INTO photo_edit (id, carousel_id, slide_id, layer_id, source_photo_id, edit, status) VALUES
      ('pe1', 'car1', 'sl_1', 'ly_1', 'ph_1', 'remove_captions', 'working');
    INSERT INTO carousel_style (id, brand_id, created_by_user_id, title) VALUES
      ('st1', 'b2', 'u1', 'Bold');
    INSERT INTO brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key) VALUES
      ('as_b1', 'b1', 'u1', 'photo', 'upload', 'ready', 'a.jpg', 'image/jpeg', 100, 'r2/a'),
      ('as_b2', 'b2', 'u1', 'photo', 'upload', 'ready', 'b.jpg', 'image/jpeg', 100, 'r2/b'),
      ('as_b3', 'b3', 'u2', 'photo', 'upload', 'ready', 'c.jpg', 'image/jpeg', 100, 'r2/c');
    INSERT INTO publish_post (id, brand_id, source, caption, created_by_user_id) VALUES
      ('pp1', 'b2', 'carousel', 'hi', 'u1');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('ig1', 'instagram', '17841400000000001', 'ada');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('cig', 'b2', 'ig1', 'instagram', 'active', 'instagram_basic', 'u1', 0);
    INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, status, created_by_user_id) VALUES
      ('rr1', 'b2', 'cig', 'all_posts', 'any_comment', 'active', 'u1');
    INSERT INTO video (id, brand_id, slug, title) VALUES ('v1', 'b2', 'launch', 'Launch');
    INSERT INTO video_asset (id, video_id, file_name, content_type, kind, size_bytes, object_key, status) VALUES ('va1', 'v1', 'a.mov', 'video/quicktime', 'raw_footage', 1, 'k/a', 'ready');
    INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, object_key, status) VALUES ('vd1', 'v1', 'b.mp4', 'video/mp4', 1, 'k/b', 'ready');
    INSERT INTO video_comment (id, draft_id, author_user_id, body) VALUES ('vc1', 'vd1', 'u2', 'Trim');
  `)
})

describe('MCP tool brand resolution coverage', () => {
  it('declares an explicit brand resolver on every registered MCP tool and leaves only account, team, notification and billing tools unmetered', () => {
    const unmetered = new Set(['list_brands', 'verify_connection', ...[...TEAM_TOOLS, ...NOTIFICATION_TOOLS, ...BILLING_TOOLS].map(({ tool }) => tool.name)])
    expect(MCP_TOOLS.length).toBeGreaterThanOrEqual(45)
    for (const entry of MCP_TOOLS) {
      if (unmetered.has(entry.tool.name)) {
        expect(entry.brand).toBe('none')
      } else {
        expect(typeof entry.brand, `${entry.tool.name} must declare a brand resolver`).toBe('function')
      }
    }
  })

  it('resolves brand ownership across every resource kind and returns unowned for foreign or missing ids', async () => {
    expect(await byOptionalBrand(ada, {})).toEqual({ kind: 'brand', brandId: 'b1' })
    expect(await byOptionalBrand(ada, { brandId: 'b2' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byOptionalBrand(ada, { brandId: 'b3' })).toEqual({ kind: 'unowned' })

    expect(await byCarouselId(ada, { carouselId: 'car1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byCarouselId(ben, { carouselId: 'car1' })).toEqual({ kind: 'unowned' })

    expect(await byConversionId(ada, { conversionId: 'vc1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byListCarousels(ada, { conversionId: 'vc1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byListCarousels(ada, { conversionId: 'vc1', brandId: 'b1' })).toEqual({ kind: 'unowned' })

    expect(await byBrandTarget(ada, { carouselId: 'car1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byBrandTarget(ada, { brandId: 'b1' })).toEqual({ kind: 'brand', brandId: 'b1' })
    // Neither: the first brand, as the server instructions promise. Both: the tool answers with the issue.
    expect(await byBrandTarget(ada, {})).toEqual({ kind: 'brand', brandId: 'b1' })
    expect(await byBrandTarget(ada, { brandId: 'b1', carouselId: 'car1' })).toEqual({ kind: 'unowned' })

    expect(await byStyleId(ada, { styleId: 'st1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byExportId(ada, { exportId: 'ex1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byVideoId(ada, { videoId: 'pa1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byVideoProjectId(ada, { videoId: 'v1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byVideoProjectId(ben, { videoId: 'v1' })).toEqual({ kind: 'unowned' })
    expect(await byVideoFile(ada, { type: 'asset', fileId: 'va1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byVideoFile(ada, { type: 'draft', fileId: 'vd1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byVideoFile(ada, { type: 'draft', fileId: 'va1' })).toEqual({ kind: 'unowned' })
    expect(await byVideoFile(ben, { type: 'draft', fileId: 'vd1' })).toEqual({ kind: 'unowned' })
    expect(await byVideoComment(ada, { commentId: 'vc1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byVideoComment(ben, { commentId: 'vc1' })).toEqual({ kind: 'unowned' })
    expect(await byVideoComment(ada, { commentId: 'nope' })).toEqual({ kind: 'unowned' })
    expect(await byGetPhoto(ada, { photoId: 'ph_1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byGetPhoto(ada, { photoId: 'as_b1' })).toEqual({ kind: 'brand', brandId: 'b1' })
    expect(await byGetPhoto(ada, { photoIds: ['ph_1', 'as_b2'] })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byGetPhoto(ada, { photoIds: ['as_b1', 'as_b3'] })).toEqual({ kind: 'brand', brandId: 'b1' })
    expect(await byGetPhoto(ada, { photoIds: ['as_b3', 'missing'] })).toEqual({ kind: 'unowned' })
    expect(await byGetPhoto(ada, { photoId: 'ph_1', photoIds: ['as_b2'] })).toEqual({ kind: 'unowned' })
    expect(await byGetPhoto(ada, { photoIds: ['as_b1', 'as_b2'] })).toEqual({
      kind: 'error',
      result: {
        ok: false,
        error: 'invalid_input',
        issues: [{ path: 'photoIds', message: 'All photoIds must belong to the same brand.', received: 'ids from 2 brands', expected: 'ids of one brand' }],
        message: 'All photoIds must belong to the same brand.',
      },
    })
    expect(await byUploadId(ada, { uploadId: 'as_b2' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byPublishPostId(ada, { postId: 'pp1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byPublishPostId(ben, { postId: 'pp1' })).toEqual({ kind: 'unowned' })
    expect(await byReplyRuleId(ada, { ruleId: 'rr1' })).toEqual({ kind: 'brand', brandId: 'b2' })
    expect(await byReplyRuleId(ben, { ruleId: 'rr1' })).toEqual({ kind: 'unowned' })
    expect(await byReplyRuleId(ada, { ruleId: 'missing' })).toEqual({ kind: 'unowned' })
  })

  it('handles single-brand, unowned, chunked (>50 ids), and mixed-brand upload batches', async () => {
    expect(await byUploadIds(ada, { uploadIds: ['as_b1', 'as_b3'] })).toEqual({ kind: 'brand', brandId: 'b1' })
    expect(await byUploadIds(ada, { uploadIds: ['as_b3', 'missing'] })).toEqual({ kind: 'unowned' })
    expect(await byUploadIds(ada, { uploadIds: ['as_b1', 'as_b2'] })).toEqual({
      kind: 'error',
      result: {
        ok: false,
        error: 'invalid_input',
        issues: [{ path: 'uploadIds', message: 'All uploadIds must belong to the same brand.', received: 'ids from 2 brands', expected: 'ids of one brand' }],
        message: 'All uploadIds must belong to the same brand.',
      },
    })
    expect(await byUploadTokens(ada, { uploadTokens: ['as_b1', 'as_b2'] })).toEqual({
      kind: 'error',
      result: expect.objectContaining({ error: 'invalid_input', issues: [expect.objectContaining({ path: 'uploadTokens' })] }),
    })

    // A video's token is its media id. Its brand counts beside the images' brands.
    sqlite.exec(`
      INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes) VALUES
        ('m_b1', 'b1', 'u1', 'video', 'ready', 'a.mp4', 'video/mp4', 1), ('m_b2', 'b2', 'u1', 'video', 'ready', 'b.mp4', 'video/mp4', 1);
    `)
    expect(await byUploadTokens(ada, { uploadTokens: ['m_b1', 'as_b1'] })).toEqual({ kind: 'brand', brandId: 'b1' })
    expect(await byUploadTokens(ada, { uploadTokens: ['m_b2', 'as_b1'] })).toMatchObject({ kind: 'error' })
    expect(await byPostSource(ada, { mediaIds: ['m_b1'] })).toEqual({ kind: 'brand', brandId: 'b1' })
    expect(await byPostSource(ada, { mediaIds: ['m_b1', 'm_b2'] })).toMatchObject({ kind: 'error' })
    expect(await byPostSource(ada, { carouselId: 'c1', mediaIds: ['m_b1'] })).toMatchObject({ kind: 'error', result: { error: 'invalid_input' } })

    // 75 IDs exceed a single 50-item chunk and still resolve cleanly within D1's parameter ceiling.
    const manyIds = ['as_b1', ...Array.from({ length: 74 }, (_, i) => `missing_${i}`)]
    expect(await byUploadIds(ada, { uploadIds: manyIds })).toEqual({ kind: 'brand', brandId: 'b1' })

    const manyPhotos = ['ph_1', ...Array.from({ length: 74 }, (_, i) => `ph_missing_${i}`)]
    expect(await byGetPhoto(ada, { photoIds: manyPhotos })).toEqual({ kind: 'brand', brandId: 'b2' })
  })
})

describe('get_photo brand resolution with billing on', () => {
  const testEnv = env as unknown as Record<string, unknown>

  beforeEach(() => {
    testEnv.BILLING_ENABLED = 'true'
    testEnv.BETTER_AUTH_URL = 'https://glendy.ai'
  })

  it('runs a batch get_photo through executeMcpTool instead of throwing in the brand resolver', async () => {
    const result = await executeMcpTool(ada, 'get_photo', { photoIds: ['as_b1'] })
    expect(result.kind).toBe('result')
  })

  it('still resolves a single photoId get_photo when billing is on', async () => {
    const result = await executeMcpTool(ada, 'get_photo', { photoId: 'as_b1' })
    expect(result.kind).toBe('result')
  })

  it('rejects a mixed-brand photoIds batch before the tool runs', async () => {
    expect(await executeMcpTool(ada, 'get_photo', { photoIds: ['as_b1', 'as_b2'] })).toMatchObject({
      kind: 'result',
      isError: true,
      result: { ok: false, error: 'invalid_input', message: 'All photoIds must belong to the same brand.' },
    })
  })

  it('counts one photoIds batch as one MCP call', async () => {
    const freeUsed = () =>
      (sqlite.prepare(`SELECT coalesce(sum(call_count), 0) AS n FROM agent_call_free_weekly_usage WHERE user_id = 'u1'`).get() as { n: number }).n
    expect(freeUsed()).toBe(0)
    await executeMcpTool(ada, 'get_photo', { photoIds: ['as_b1', 'missing_photo'] })
    expect(freeUsed()).toBe(1)
  })

  it('lets every batch tool from the quota work resolve a brand without throwing', async () => {
    const calls: [string, Record<string, unknown>][] = [
      ['get_photo', { photoIds: ['as_b2', 'ph_1'] }],
      ['get_frame', { carouselId: 'car1', frames: [{ slide: 1 }] }],
      ['cut_frame', { carouselId: 'car1', timesMs: [0] }],
      ['create_frame', { carouselId: 'car1', frames: [{ layers: [] }] }],
      ['update_frame', { carouselId: 'car1', frameId: 'sl_1', ops: [{ op: 'layer.remove', slideId: 'sl_1', layerId: 'ly_1' }] }],
    ]
    for (const [name, args] of calls) {
      await expect(executeMcpTool(ada, name, args), name).resolves.toMatchObject({ kind: 'result' })
    }
  })
})
