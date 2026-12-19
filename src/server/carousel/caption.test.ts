import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { DRAFT_MODEL } from '#/server/carousel/ai'
import { migratedDrizzle } from '#/server/db/test-db'
import { startFakeAi } from '../../../scripts/fake-ai.ts'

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

const { clampCaption, draftCaption } = await import('./caption')
const { createScratchCarousel } = await import('./carousels')
const { runTool } = await import('./tools')
const { creditWallet, debitWallet, walletBalanceMicros } = await import('#/server/billing/wallet')

const dana = { userId: 'u1' }
const other = { userId: 'u2' }

let fakeAi: Awaited<ReturnType<typeof startFakeAi>>
let fakeAiOrigin = ''

beforeAll(async () => {
  fakeAi = await startFakeAi(0)
  fakeAiOrigin = `http://127.0.0.1:${(fakeAi.address() as AddressInfo).port}`
})

afterAll(async () => {
  await new Promise<void>((resolve) => fakeAi.close(() => resolve()))
})

function seedCarousel(opts: { id?: string; conversionId?: string | null; status?: string; slides?: unknown[]; title?: string } = {}) {
  const id = opts.id ?? 'c1'
  const doc = JSON.stringify({
    version: 2,
    aspect: '4:5',
    title: opts.title ?? 'Morning Sourdough',
    slides: opts.slides ?? [
      {
        id: 'sl_1',
        background: '#ffffff',
        layers: [{ id: 'ly_1', type: 'html', x: 0, y: 0, w: 1, h: 0.3, html: '<h1>3 mistakes killing your sourdough crust</h1>' }],
      },
      {
        id: 'sl_2',
        background: '#ffffff',
        layers: [{ id: 'ly_2', type: 'text', x: 0, y: 0, w: 1, text: 'Steam the oven for the first 20 minutes' }],
      },
      {
        id: 'sl_3',
        background: '#ffffff',
        layers: [{ id: 'ly_3', type: 'text', x: 0, y: 0, w: 1, text: 'Let it cool one full hour before slicing' }],
      },
    ],
  })
  sqlite
    .prepare(
      `INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title, doc)
       VALUES (?, ?, 'b1', 'u1', ?, ?, ?)`,
    )
    .run(id, opts.conversionId === undefined ? 'vc1' : opts.conversionId, opts.status ?? 'draft', opts.title ?? 'Morning Sourdough', doc)
}

beforeEach(() => {
  ;({ sqlite, db: mockDb } = migratedDrizzle())
  const testEnv = env as unknown as Record<string, unknown>
  testEnv.BILLING_ENABLED = 'true'
  testEnv.AI_WALLET_ENABLED = 'true'
  testEnv.AI_GATEWAY_BASE_URL = fakeAiOrigin
  testEnv.AI_GATEWAY_TOKEN = ''

  sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1);
    INSERT INTO user (id, name, email, email_verified) VALUES ('u2', 'Other', 'other@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana Bakery');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u2', 'Other Brand');
    INSERT INTO post (id, platform, platform_post_id, permalink, media_type, duration_ms)
      VALUES ('p1', 'tiktok', 'tt1', 'https://tiktok.com/1', 'video', 25000);
    INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source)
      VALUES ('pa1', 'p1', 'video', 0, 'videos/p1.mp4', 'video/mp4', 1000, 'apify');
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status)
      VALUES ('vc1', 'b1', 'p1', 'u1', 'ready');
    INSERT INTO video_transcript (asset_id, model, language, has_speech, text, segments)
      VALUES ('pa1', 'whisper', 'en', 1, 'Here is why your sourdough crust turns pale. Always trap steam in the Dutch oven for twenty minutes.', '${JSON.stringify([
        { startMs: 0, endMs: 4000, text: 'Here is why your sourdough crust turns pale.' },
        { startMs: 4000, endMs: 9000, text: 'Always trap steam in the Dutch oven for twenty minutes.' },
      ])}');
  `)
})

describe('clampCaption', () => {
  it('returns trimmed text when within maxLength and trims on a word boundary when over', () => {
    expect(clampCaption('  Hello world  ', 50)).toBe('Hello world')
    expect(clampCaption('alpha beta gamma delta epsilon', 18)).toBe('alpha beta gamma')
    expect(clampCaption('superlongwordwithoutspaces', 10)).toBe('superlongw')
  })
})

describe('draftCaption', () => {
  it('checks ownership, draft status, and slide ordinals before charging', async () => {
    seedCarousel()
    seedCarousel({ id: 'c_gen', status: 'generating' })
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 1_000_000, idempotencyKey: 'topup:1' })

    expect(await draftCaption(other, { carouselId: 'c1', requestId: crypto.randomUUID(), maxLength: 2200 })).toEqual({ ok: false, error: 'not_found' })
    expect(await draftCaption(dana, { carouselId: 'c_gen', requestId: crypto.randomUUID(), maxLength: 2200 })).toEqual({ ok: false, error: 'not_draft' })
    expect(await draftCaption(dana, { carouselId: 'c1', requestId: crypto.randomUUID(), ordinals: [0, 99], maxLength: 2200 })).toEqual({ ok: false, error: 'bad_slides' })
    expect(await draftCaption(dana, { carouselId: 'c1', requestId: crypto.randomUUID(), ordinals: [1, 1], maxLength: 2200 })).toEqual({ ok: false, error: 'bad_slides' })
    expect(await walletBalanceMicros('u1')).toBe(1_000_000)
  })

  it('returns insufficient_funds before calling the model when the wallet is empty', async () => {
    seedCarousel()
    await creditWallet({ userId: 'u1', entryType: 'free_grant', amountMicros: 1_000_000, idempotencyKey: 'free_grant:welcome:u1' })
    await debitWallet({ userId: 'u1', entryType: 'ai_charge', amountMicros: 1_000_000, idempotencyKey: 'ai:drain' })

    const res = await draftCaption(dana, { carouselId: 'c1', requestId: crypto.randomUUID(), maxLength: 2200 })
    expect(res).toEqual({ ok: false, error: 'insufficient_funds' })
  })

  it('drafts a caption from selected slides, records an idempotent caption_draft charge, and respects maxLength', async () => {
    seedCarousel()
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 1_000_000, idempotencyKey: 'topup:draft' })

    const requestId = crypto.randomUUID()
    const res = await draftCaption(dana, {
      carouselId: 'c1',
      requestId,
      ordinals: [1, 2],
      platform: 'tiktok',
      maxLength: 80,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.caption.length).toBeLessThanOrEqual(80)
    expect(res.caption).toContain('Steam the oven for the first 20 minutes')

    const balanceAfter = await walletBalanceMicros('u1')
    // Top-up ($1.00) + auto welcome credit ($1.00) minus the caption_draft charge.
    expect(balanceAfter).toBeLessThan(2_000_000)

    const ledgerRow = sqlite
      .prepare(`SELECT entry_type, carousel_id, metadata FROM wallet_ledger WHERE idempotency_key = ?`)
      .get(`ai:caption:u1:c1:${requestId}`) as { entry_type: string; carousel_id: string; metadata: string }
    expect(ledgerRow.entry_type).toBe('ai_charge')
    expect(ledgerRow.carousel_id).toBe('c1')
    expect(JSON.parse(ledgerRow.metadata)).toMatchObject({
      kind: 'ai_charge',
      operation: 'caption_draft',
      model: DRAFT_MODEL,
    })
  })

  it('includes the transcript and brand style instructions from the newest successful get_style call in the model prompt', async () => {
    seedCarousel()
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 1_000_000, idempotencyKey: 'topup:style' })

    sqlite.exec(`
      INSERT INTO carousel_style (id, brand_id, title, instructions, created_by_user_id)
        VALUES ('st_old', 'b1', 'Old Style', 'Write like a textbook.', 'u1');
      INSERT INTO carousel_style (id, brand_id, title, instructions, created_by_user_id)
        VALUES ('st_new', 'b1', 'Warm Baker', 'Warm, punchy sentences. End with one question for bakers.', 'u1');
      INSERT INTO carousel_conversation (id, carousel_id, title, created_by_user_id, created_at, updated_at)
        VALUES ('draft-c1', 'c1', 'Convert to carousel', 'u1', 1000, 1000);
      INSERT INTO carousel_conversation (id, carousel_id, title, created_by_user_id, created_at, updated_at)
        VALUES ('ask-1', 'c1', 'Restyle', 'u1', 2000, 2000);
    `)
    sqlite
      .prepare(`INSERT INTO carousel_message (id, conversation_id, seq, role, content) VALUES (?, ?, ?, ?, ?)`)
      .run(
        'm1',
        'draft-c1',
        1,
        'assistant',
        JSON.stringify([
          {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'tc_old', type: 'function', function: { name: 'get_style', arguments: JSON.stringify({ styleId: 'st_old' }) } }],
          },
        ]),
      )
    sqlite
      .prepare(`INSERT INTO carousel_message (id, conversation_id, seq, role, content) VALUES (?, ?, ?, ?, ?)`)
      .run(
        'm2',
        'draft-c1',
        2,
        'user',
        JSON.stringify([{ role: 'tool', toolCallId: 'tc_old', content: [{ type: 'text', content: 'The style "Old Style".' }] }]),
      )
    sqlite
      .prepare(`INSERT INTO carousel_message (id, conversation_id, seq, role, content) VALUES (?, ?, ?, ?, ?)`)
      .run(
        'm3',
        'ask-1',
        1,
        'assistant',
        JSON.stringify([
          {
            role: 'assistant',
            content: '',
            toolCalls: [{ id: 'tc_new', type: 'function', function: { name: 'get_style', arguments: JSON.stringify({ styleId: 'st_new' }) } }],
          },
        ]),
      )
    sqlite
      .prepare(`INSERT INTO carousel_message (id, conversation_id, seq, role, content) VALUES (?, ?, ?, ?, ?)`)
      .run(
        'm4',
        'ask-1',
        2,
        'user',
        JSON.stringify([{ role: 'tool', toolCallId: 'tc_new', content: [{ type: 'text', content: 'The style "Warm Baker".' }] }]),
      )

    const seenBodies: string[] = []
    const origFetch = globalThis.fetch
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (typeof init?.body === 'string' && String(input).includes('/anthropic/v1/messages')) {
        seenBodies.push(init.body)
      }
      return origFetch(input, init)
    })

    try {
      const res = await draftCaption(dana, { carouselId: 'c1', requestId: crypto.randomUUID(), platform: 'instagram', maxLength: 2200 })
      expect(res.ok).toBe(true)
      expect(seenBodies).toHaveLength(1)
      expect(seenBodies[0]).toContain('Warm, punchy sentences. End with one question for bakers.')
      expect(seenBodies[0]).not.toContain('Write like a textbook.')
      expect(seenBodies[0]).toContain('Always trap steam in the Dutch oven')
      expect(seenBodies[0]).toContain('Target platform: Instagram')
    } finally {
      spy.mockRestore()
    }
  })

  it('works for a scratch carousel without a transcript or style and returns caption_failed on provider error', async () => {
    const scratch = await createScratchCarousel(dana, { title: 'Quick Tips' })
    if (!scratch.ok) throw new Error('scratch failed')
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 1_000_000, idempotencyKey: 'topup:scratch' })

    const okRes = await draftCaption(dana, { carouselId: scratch.carousel.id, requestId: crypto.randomUUID(), maxLength: 2200 })
    expect(okRes.ok).toBe(true)

    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('upstream error', { status: 503 }))
    try {
      const failRes = await draftCaption(dana, { carouselId: scratch.carousel.id, requestId: crypto.randomUUID(), maxLength: 2200 })
      expect(failRes).toEqual({ ok: false, error: 'caption_failed' })
    } finally {
      spy.mockRestore()
    }
  })
})

describe('the draft_caption tool', () => {
  const ledgerRows = (carouselId = 'c1') => (sqlite.prepare(`SELECT COUNT(*) AS n FROM wallet_ledger WHERE carousel_id = ?`).get(carouselId) as { n: number }).n

  it('returns a caption for the slides the creator numbers, and a retried batch charges once', async () => {
    seedCarousel()
    await creditWallet({ userId: 'u1', entryType: 'topup', amountMicros: 1_000_000, idempotencyKey: 'topup:tool' })
    const call = { carouselId: 'c1', batchId: crypto.randomUUID(), slides: [2, 3], platform: 'instagram', maxLength: 300 }

    const first = await runTool(dana, 'draft_caption', call)
    expect(first).toMatchObject({ ok: true, caption: expect.stringContaining('Steam the oven for the first 20 minutes') })
    const balance = await walletBalanceMicros('u1')
    expect(ledgerRows()).toBe(1)

    expect(await runTool(dana, 'draft_caption', call)).toEqual(first)
    expect(await walletBalanceMicros('u1')).toBe(balance)
    expect(ledgerRows()).toBe(1)
  })

  it('names typed errors: another creator, a slide that is not there, and an empty wallet', async () => {
    seedCarousel()
    expect(await runTool(other, 'draft_caption', { carouselId: 'c1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await runTool(other, 'draft_caption', { carouselId: 'c1', slides: [1] })).toEqual({ ok: false, error: 'not_found' })
    expect(await runTool(dana, 'draft_caption', { carouselId: 'c1', slides: [0] })).toMatchObject({ ok: false, error: 'invalid_input' })
    await creditWallet({ userId: 'u1', entryType: 'free_grant', amountMicros: 1_000_000, idempotencyKey: 'free_grant:welcome:u1' })
    await debitWallet({ userId: 'u1', entryType: 'ai_charge', amountMicros: 1_000_000, idempotencyKey: 'ai:drain' })
    expect(await runTool(dana, 'draft_caption', { carouselId: 'c1', slides: [9] })).toEqual({ ok: false, error: 'bad_slides' })
    expect(await runTool(dana, 'draft_caption', { carouselId: 'c1' })).toEqual({ ok: false, error: 'insufficient_funds' })
  })
})
