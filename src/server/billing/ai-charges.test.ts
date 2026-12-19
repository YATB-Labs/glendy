import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import { DRAFT_MODEL, IMAGE_MODEL } from '#/server/carousel/ai'
import { migratedDrizzle } from '#/server/db/test-db'
import { startFakeAi } from '../../../scripts/fake-ai.ts'

let mockDb: ReturnType<typeof migratedDrizzle>['db']
let sqlite: ReturnType<typeof migratedDrizzle>['sqlite']
let media = new Map<string, Uint8Array>()

vi.mock('#/server/db/client', () => ({
  get db() {
    return mockDb
  },
}))
vi.mock('#/server/carousel/processor', () => ({
  processorFetch: () => Promise.reject(new Error('not used')),
}))

const { chargeAiCall } = await import('./ai-charges')
const { creditWallet, debitWallet, walletBalanceMicros } = await import('./wallet')
const { createScratchCarousel, deleteCarousel, generateCarousel } = await import('#/server/carousel/carousels')
const { askToolWithUsage } = await import('#/server/carousel/ai')
const { editPhoto, photoEditForRun, removeCaptions } = await import('#/server/carousel/photo-edits')
const { askForTakes, askGlendy, retryTake } = await import('#/server/carousel/takes')
const { draftCaption } = await import('#/server/carousel/caption')

const dana = { userId: 'u1' }

// Minimal 1x1 JPEG bytes so jpegSize() accepts the fake edited photo.
const TINY_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
)

let fakeAi: Awaited<ReturnType<typeof startFakeAi>>
let fakeAiOrigin = ''

beforeAll(async () => {
  fakeAi = await startFakeAi(0)
  fakeAiOrigin = `http://127.0.0.1:${(fakeAi.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => fakeAi.close(() => resolve()))
})

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  media = new Map()
  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BILLING_ENABLED = 'true'
  testEnv.AI_WALLET_ENABLED = 'true'
  testEnv.GLENDY_AGENT_ENABLED = 'true'
  testEnv.BYOM_ENABLED = 'false'
  testEnv.AI_GATEWAY_BASE_URL = fakeAiOrigin
  testEnv.AI_GATEWAY_TOKEN = ''
  testEnv.MEDIA = {
    get: async (key: string) => {
      const bytes = media.get(key)
      return bytes ? { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) } : null
    },
    put: async (key: string, body: Uint8Array) => {
      media.set(key, new Uint8Array(body))
    },
    list: async () => ({ objects: [], truncated: false }),
    delete: async (key: string) => {
      media.delete(key)
    },
  }
  testEnv.CAROUSEL = { get: async () => { throw new Error('missing') }, create: async () => ({ id: 'wf-c' }) }
  testEnv.PHOTO_EDIT = { get: async () => { throw new Error('missing') }, create: async () => ({ id: 'wf-pe' }) }
  testEnv.TAKE_REQUEST = { get: async () => { throw new Error('missing') }, create: async () => ({ id: 'wf-tr' }) }
  testEnv.CAROUSEL_ASK = { get: async () => { throw new Error('missing') }, create: async () => ({ id: 'wf-ca' }) }
  testEnv.TAKE = { get: async () => { throw new Error('missing') }, create: async () => ({ id: 'wf-tk' }) }

  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Studio');
    INSERT INTO post (id, platform, platform_post_id, permalink, media_type, duration_ms)
      VALUES ('p1', 'tiktok', 'tt1', 'https://tiktok.com/1', 'video', 15000);
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status)
      VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
  `)
})

describe('Auditable AI call credit deduction (+20% margin)', () => {
  it('records model, tokens, apiCostMicros, marginBps=2000, deduplicates retries, and survives carousel deletion', async () => {
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 1_000_000, idempotencyKey: 'topup:seed' })
    const created = await createScratchCarousel(dana, { title: 'Billed Deck' })
    if (!created.ok) throw new Error('scratch failed')

    const callInput = {
      userId: 'u1',
      carouselId: created.carousel.id,
      idempotencyKey: `ai:draft:${created.carousel.id}:1:1`,
      operation: 'draft_turn' as const,
      model: DRAFT_MODEL,
      usage: { inputTokens: 20_000, outputTokens: 2_000, cacheReadTokens: 50_000, cacheWriteTokens: 0, cacheWrite1hTokens: 0 },
    }
    const first = await chargeAiCall(callInput)
    expect(first).toEqual({ chargedMicros: 4_200, applied: true, balanceMicros: 995_800 })

    // Replaying the same Workflow step key is an exact no-op.
    const replay = await chargeAiCall(callInput)
    expect(replay).toEqual({ chargedMicros: 4_200, applied: false, balanceMicros: 995_800 })

    // Deleting the carousel leaves the audit row and deducted balance intact.
    await deleteCarousel(dana, { carouselId: created.carousel.id })
    expect(await walletBalanceMicros('u1')).toBe(995_800)

    const row = sqlite
      .prepare(`SELECT entry_type, amount_micros, carousel_id, metadata FROM wallet_ledger WHERE idempotency_key = ?`)
      .get(callInput.idempotencyKey) as { entry_type: string; amount_micros: number; carousel_id: string; metadata: string }
    expect(row.entry_type).toBe('ai_charge')
    expect(row.amount_micros).toBe(-4_200)
    expect(row.carousel_id).toBe(created.carousel.id)
    expect(JSON.parse(row.metadata)).toMatchObject({
      kind: 'ai_charge',
      model: DRAFT_MODEL,
      operation: 'draft_turn',
      inputTokens: 20_000,
      outputTokens: 2_000,
      cacheReadTokens: 50_000,
      apiCostMicros: 3_500,
      marginBps: 2000,
      chargedMicros: 4_200,
    })
  })

  it('captures token usage from fake-ai on both non-streaming and streaming askToolWithUsage calls', async () => {
    const planRes = await askToolWithUsage({
      model: DRAFT_MODEL,
      tool: { name: 'plan_takes', description: 'plan', input_schema: { type: 'object' } },
      schema: z.object({ reply: z.string(), groups: z.array(z.unknown()) }),
      maxTokens: 1000,
      failure: 'takes_failed',
      content: [{ type: 'text', text: 'Make a bold hook version for slide 1' }],
    })
    expect(planRes.usage?.inputTokens).toBeGreaterThan(0)
    expect(planRes.usage?.outputTokens).toBeGreaterThan(0)

    let streamedChunks = 0
    const writeRes = await askToolWithUsage({
      model: DRAFT_MODEL,
      tool: { name: 'write_take', description: 'write', input_schema: { type: 'object' } },
      schema: z.object({ layers: z.array(z.unknown()) }),
      maxTokens: 1000,
      failure: 'takes_failed',
      content: [{ type: 'text', text: 'Write slide take layers' }],
      onArgs: () => {
        streamedChunks++
      },
    })
    expect(streamedChunks).toBeGreaterThan(0)
    expect(writeRes.usage?.inputTokens).toBeGreaterThan(0)
    expect(writeRes.usage?.outputTokens).toBeGreaterThan(0)
  })

  it('deducts remove_captions once per attempt and enforces pre-flight insufficient_funds across carousel AI entrypoints', async () => {
    // Seed a draft carousel with a photo layer and original R2 photo.
    const doc = JSON.stringify({
      version: 2,
      aspect: '4:5',
      slides: [
        {
          id: 'sl_slide0001',
          background: '#ffffff',
          layers: [{ id: 'ly_photo001', type: 'photo', photoId: 'ph_orig1', x: 0, y: 0, w: 1, h: 1, fit: 'cover', opacity: 1 }],
        },
      ],
    })
    sqlite.exec(`
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, doc)
        VALUES ('c1', 'vc1', 'b1', 'u1', 'draft', '${doc}');
      INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status)
        VALUES ('c_failed', 'vc1', 'b1', 'u1', 'failed');
      INSERT INTO carousel_photo (id, conversion_id, brand_id, origin, r2_key, width, height)
        VALUES ('ph_orig1', 'vc1', 'b1', 'frame', 'photos/orig1.jpg', 1, 1);
      INSERT INTO take_request (id, carousel_id, slide_id, request_key, text, parent_take_ids, status, model, created_by_user_id)
        VALUES ('tr_1', 'c1', 'sl_slide0001', '00000000-0000-4000-8000-000000000001', 'Try bold', '[]', 'planned', '${DRAFT_MODEL}', 'u1');
      INSERT INTO slide_take (id, carousel_id, slide_id, ordinal, origin, name, status, slide, content_hash)
        VALUES ('tk_orig1', 'c1', 'sl_slide0001', 0, 'original', 'Original', 'ready', '{"id":"sl_slide0001","background":"#ffffff","layers":[]}', 'h1');
      INSERT INTO slide_take (id, carousel_id, slide_id, request_id, parent_take_id, ordinal, origin, name, status, model)
        VALUES ('tk_fail1', 'c1', 'sl_slide0001', 'tr_1', 'tk_orig1', 0, 'generated', 'Bold', 'failed', '${DRAFT_MODEL}');
    `)
    media.set('photos/orig1.jpg', TINY_JPEG)

    // Drain the $1.00 hosted welcome credit down to $0 -> all 5 carousel AI entrypoints return insufficient_funds.
    await creditWallet({ userId: 'u1', entryType: 'free_grant', amountMicros: 1_000_000, idempotencyKey: 'free_grant:welcome:u1' })
    await debitWallet({ userId: 'u1', entryType: 'ai_charge', amountMicros: 1_000_000, idempotencyKey: 'ai:drain' })
    expect(await walletBalanceMicros('u1')).toBe(0)

    expect(await generateCarousel(dana, { carouselId: 'c_failed' })).toEqual({ ok: false, error: 'insufficient_funds' })
    expect(await askGlendy(dana, { carouselId: 'c1', requestKey: crypto.randomUUID(), text: 'Brighter' })).toEqual({ ok: false, error: 'insufficient_funds' })
    expect(await askForTakes(dana, { carouselId: 'c1', slideId: 'sl_slide0001', requestKey: crypto.randomUUID(), text: 'Shorter' })).toEqual({ ok: false, error: 'insufficient_funds' })
    expect(await retryTake(dana, { takeId: 'tk_fail1' })).toEqual({ ok: false, error: 'insufficient_funds' })
    expect(await removeCaptions(dana, { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_photo001' })).toEqual({ ok: false, error: 'insufficient_funds' })
    expect(await draftCaption(dana, { carouselId: 'c1', requestId: crypto.randomUUID(), maxLength: 2200 })).toEqual({ ok: false, error: 'insufficient_funds' })

    // Top up $1.00 -> removeCaptions starts and editPhoto bills IMAGE_MODEL once (48,000 micros).
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 1_000_000, idempotencyKey: 'topup:refill' })
    const started = await removeCaptions(dana, { carouselId: 'c1', slideId: 'sl_slide0001', layerId: 'ly_photo001' })
    if (!started.ok) throw new Error('removeCaptions failed')
    const run = await photoEditForRun(started.edit.id, 1)
    if (!run) throw new Error('photoEditForRun returned null')
    expect(run.userId).toBe('u1')

    await editPhoto(started.edit.id, run)
    // Rerunning editPhoto hits R2 cache and idempotency key -> zero double-charge.
    await editPhoto(started.edit.id, run)
    // Fake AI Gateway reports exact raw USD cost $0.036 -> +20% = 43,200 micros (replaces $0.04 fallback).
    expect(await walletBalanceMicros('u1')).toBe(956_800)

    const photoCharge = sqlite
      .prepare(`SELECT amount_micros, metadata FROM wallet_ledger WHERE idempotency_key = ?`)
      .get(`ai:remove-captions:${started.edit.id}:1`) as { amount_micros: number; metadata: string }
    expect(photoCharge.amount_micros).toBe(-43_200)
    expect(JSON.parse(photoCharge.metadata)).toMatchObject({
      kind: 'ai_charge',
      model: IMAGE_MODEL,
      operation: 'remove_captions',
      units: { images: 1 },
      costSource: 'ai_gateway',
      gatewayLogId: expect.stringMatching(/^aig_fake_/),
      apiCostMicros: 36_000,
      marginBps: 2000,
      chargedMicros: 43_200,
    })
  })

  it('reads env.AI.gateway().getLog(logId) with retry on async flush, skips $0 cached hits, and falls back when log.cost is absent', async () => {
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 1_000_000, idempotencyKey: 'topup:gw' })
    const testEnv = env as unknown as Record<string, unknown>
    testEnv.AI_GATEWAY_BASE_URL = ''
    testEnv.AI_GATEWAY_ID = 'glendy'

    let calls = 0
    testEnv.AI = {
      gateway: () => ({
        getLog: async (id: string) => {
          calls++
          if (id === 'log_retry') {
            if (calls === 1) throw new Error('AiGatewayLogNotFound')
            return { id, cost: 0.0125, cached: false, tokens_in: 4000, tokens_out: 600 }
          }
          if (id === 'log_cached') {
            return { id, cost: 0, cached: true, tokens_in: 4000, tokens_out: 600 }
          }
          return { id, cost: undefined, cached: false }
        },
      }),
    }

    // 1. Retries after initial AiGatewayLogNotFound and bills exact $0.0125 + 20% = 15,000 micros.
    const retried = await chargeAiCall({
      userId: 'u1',
      carouselId: 'c1',
      idempotencyKey: 'ai:gw:retry',
      operation: 'draft_turn',
      model: DRAFT_MODEL,
      gatewayLogId: 'log_retry',
    })
    expect(calls).toBe(2)
    expect(retried).toEqual({ chargedMicros: 15_000, applied: true, balanceMicros: 985_000 })
    const retryMeta = JSON.parse(
      (sqlite.prepare(`SELECT metadata FROM wallet_ledger WHERE idempotency_key = 'ai:gw:retry'`).get() as { metadata: string }).metadata,
    )
    expect(retryMeta).toMatchObject({ costSource: 'ai_gateway', gatewayLogId: 'log_retry', apiCostMicros: 12_500, chargedMicros: 15_000 })

    // 2. Cached $0 gateway hit writes zero ledger rows.
    const cachedHit = await chargeAiCall({
      userId: 'u1',
      carouselId: 'c1',
      idempotencyKey: 'ai:gw:cached',
      operation: 'draft_turn',
      model: DRAFT_MODEL,
      gatewayLogId: 'log_cached',
      usage: { inputTokens: 4000, outputTokens: 600, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 },
    })
    expect(cachedHit).toEqual({ chargedMicros: 0, applied: false, balanceMicros: null })

    // 3. Log without `cost` falls back to token pricing while keeping gatewayLogId for audit.
    const fallback = await chargeAiCall({
      userId: 'u1',
      carouselId: 'c1',
      idempotencyKey: 'ai:gw:fallback',
      operation: 'draft_turn',
      model: DRAFT_MODEL,
      gatewayLogId: 'log_no_cost',
      usage: { inputTokens: 1000, outputTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 },
    })
    expect(fallback).toEqual({ chargedMicros: 420, applied: true, balanceMicros: 984_580 })
    const fbMeta = JSON.parse(
      (sqlite.prepare(`SELECT metadata FROM wallet_ledger WHERE idempotency_key = 'ai:gw:fallback'`).get() as { metadata: string }).metadata,
    )
    expect(fbMeta).toMatchObject({ costSource: 'token_pricing', gatewayLogId: 'log_no_cost', apiCostMicros: 350, chargedMicros: 420 })
  })

  it('writes zero ledger rows and bypasses funds gates when BILLING_ENABLED is false (self-hosted)', async () => {
    ;(env as unknown as Record<string, unknown>).BILLING_ENABLED = 'false'
    const res = await chargeAiCall({
      userId: 'u1',
      carouselId: 'c1',
      idempotencyKey: 'ai:self-hosted:1',
      operation: 'draft_turn',
      model: DRAFT_MODEL,
      usage: { inputTokens: 10_000, outputTokens: 1_000, cacheReadTokens: 0, cacheWriteTokens: 0, cacheWrite1hTokens: 0 },
    })
    expect(res).toEqual({ chargedMicros: 0, applied: false, balanceMicros: null })
    const rows = sqlite.prepare(`SELECT count(*) AS n FROM wallet_ledger`).get() as { n: number }
    expect(rows.n).toBe(0)
  })
})
