import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WELCOME_CREDIT_MICROS } from '#/lib/billing'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('./processor', () => ({ processorFetch: () => Promise.reject(new Error('the container is not used here')) }))

const { createStyledScratchCarousel } = await import('./scratch')
const { createScratchCarousel } = await import('./carousels')
const { addStarterStyles } = await import('#/server/styles/starters')
const { createStyle } = await import('#/server/styles/styles')
const { debitWallet, ensureWelcomeCredit } = await import('#/server/billing/wallet')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const startedAsks: string[] = []
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all() as Record<string, unknown>[]

Object.assign(env, {
  CAROUSEL_ASK: {
    get: async () => ({ status: async () => ({ status: 'running' }) }),
    create: async ({ id }: { id: string }) => void startedAsks.push(id),
  },
})

function seedUsers() {
  const s = harness.current.sqlite
  s.prepare(`insert into user (id, name, email, email_verified) values ('u1','Dana','d@x.com',1), ('u2','Eve','e@x.com',1)`).run()
  s.prepare(`insert into brand (id, owner_user_id, name) values ('b1','u1','Dana'), ('b2','u2','Eve')`).run()
}

beforeEach(() => {
  harness.current = migratedDrizzle()
  startedAsks.length = 0
  Object.assign(env, { BILLING_ENABLED: 'false', AI_WALLET_ENABLED: 'true', GLENDY_AGENT_ENABLED: 'true' })
  seedUsers()
})

afterEach(() => {
  Object.assign(env, { BILLING_ENABLED: 'false', AI_WALLET_ENABLED: 'false', GLENDY_AGENT_ENABLED: 'false' })
})

describe('createStyledScratchCarousel', () => {
  it('creates a scratch carousel from a starter style and queues Glendy with placeholder copy when topic is omitted', async () => {
    const [starterId] = await addStarterStyles('b1', dana.userId, ['clean-breakdown'])
    const requestId = crypto.randomUUID()

    const result = await createStyledScratchCarousel(dana, { brandId: 'b1', styleId: starterId, requestId })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.carousel.id).toBe(requestId)
    expect(result.carousel.title).toBe('Clean White Breakdown')
    expect(result.carousel.status).toBe('draft')
    expect(startedAsks).toEqual([result.askId])

    const asks = rows(`select id, carousel_id, request_key, text, status from carousel_ask`)
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({
      id: result.askId,
      carousel_id: requestId,
      request_key: requestId,
      status: 'planning',
    })
    expect(String(asks[0].text)).toContain('Clean White Breakdown')
    expect(String(asks[0].text)).toContain('placeholder')
  })

  it('uses an optional topic in both the title and the queued ask', async () => {
    const style = await createStyle(dana, {
      id: crypto.randomUUID(),
      brandId: 'b1',
      title: 'Warm Notes',
      instructions: 'Warm paper background with crisp serif headings.',
    })
    expect(style.ok).toBe(true)
    if (!style.ok) return

    const result = await createStyledScratchCarousel(dana, {
      brandId: 'b1',
      styleId: style.style.id,
      topic: '5 habits that save 3 hours every Monday',
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.carousel.title).toBe('5 habits that save 3 hours every Monday')
    const asks = rows(`select text from carousel_ask where id = '${result.askId}'`)
    expect(String(asks[0].text)).toContain('Warm Notes')
    expect(String(asks[0].text)).toContain('5 habits that save 3 hours every Monday')
  })

  it('rejects an empty style without creating a carousel', async () => {
    const empty = await createStyle(dana, { id: crypto.randomUUID(), brandId: 'b1', title: 'Empty Look', instructions: '' })
    expect(empty.ok).toBe(true)
    if (!empty.ok) return

    const result = await createStyledScratchCarousel(dana, { brandId: 'b1', styleId: empty.style.id })
    expect(result).toEqual({ ok: false, error: 'style_empty' })
    expect(rows(`select id from carousel`)).toHaveLength(0)
    expect(rows(`select id from carousel_ask`)).toHaveLength(0)
  })

  it('rejects a style owned by another user without creating a carousel', async () => {
    const [eveStarter] = await addStarterStyles('b2', eve.userId, ['clean-breakdown'])

    const result = await createStyledScratchCarousel(dana, { brandId: 'b1', styleId: eveStarter })
    expect(result).toEqual({ ok: false, error: 'not_found' })
    expect(rows(`select id from carousel`)).toHaveLength(0)
  })

  it('checks wallet funds before creating a carousel when billing is enabled, while keeping blank start free', async () => {
    Object.assign(env, { BILLING_ENABLED: 'true', AI_WALLET_ENABLED: 'true' })
    const [starterId] = await addStarterStyles('b1', dana.userId, ['clean-breakdown'])
    // Spend the welcome credit so balance is 0.
    await ensureWelcomeCredit(dana.userId)
    await debitWallet({ userId: dana.userId, entryType: 'ai_charge', amountMicros: WELCOME_CREDIT_MICROS, idempotencyKey: 'drain-1' })

    const blocked = await createStyledScratchCarousel(dana, { brandId: 'b1', styleId: starterId })
    expect(blocked).toEqual({ ok: false, error: 'insufficient_funds' })
    expect(rows(`select id from carousel`)).toHaveLength(0)
    expect(rows(`select id from carousel_ask`)).toHaveLength(0)

    const blank = await createScratchCarousel(dana, { brandId: 'b1' })
    expect(blank.ok).toBe(true)
    expect(rows(`select id from carousel`)).toHaveLength(1)
  })

  it('is idempotent on requestId and returns the existing carousel and ask even if the wallet later empties', async () => {
    Object.assign(env, { BILLING_ENABLED: 'true', AI_WALLET_ENABLED: 'true' })
    const [starterId] = await addStarterStyles('b1', dana.userId, ['clean-breakdown'])
    const requestId = crypto.randomUUID()

    const first = await createStyledScratchCarousel(dana, { brandId: 'b1', styleId: starterId, requestId, topic: 'Morning routine' })
    expect(first.ok).toBe(true)
    if (!first.ok) return

    // Drain wallet after first call succeeded.
    await debitWallet({ userId: dana.userId, entryType: 'ai_charge', amountMicros: WELCOME_CREDIT_MICROS, idempotencyKey: 'drain-after' })

    const second = await createStyledScratchCarousel(dana, { brandId: 'b1', styleId: starterId, requestId, topic: 'Morning routine' })
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.carousel.id).toBe(first.carousel.id)
    expect(second.askId).toBe(first.askId)
    expect(rows(`select id from carousel`)).toHaveLength(1)
    expect(rows(`select id from carousel_ask`)).toHaveLength(1)
  })

  it('blocks styled scratch drafting when hosted AI is disabled without creating a carousel, while blank start still works', async () => {
    const [starterId] = await addStarterStyles('b1', dana.userId, ['clean-breakdown'])
    for (const flags of [
      { BILLING_ENABLED: 'false', AI_WALLET_ENABLED: 'false', GLENDY_AGENT_ENABLED: 'false' },
      { BILLING_ENABLED: 'true', AI_WALLET_ENABLED: 'false', GLENDY_AGENT_ENABLED: 'false' },
      { BILLING_ENABLED: 'true', AI_WALLET_ENABLED: 'true', GLENDY_AGENT_ENABLED: 'false' },
      { BILLING_ENABLED: 'true', AI_WALLET_ENABLED: 'false', GLENDY_AGENT_ENABLED: 'true' },
    ]) {
      Object.assign(env, flags)
      expect(await createStyledScratchCarousel(dana, { brandId: 'b1', styleId: starterId })).toEqual({
        ok: false,
        error: 'hosted_ai_disabled',
      })
    }
    Object.assign(env, { BILLING_ENABLED: 'false', AI_WALLET_ENABLED: 'false', GLENDY_AGENT_ENABLED: 'false' })
    expect(rows(`select id from carousel`)).toHaveLength(0)
    expect(rows(`select id from carousel_ask`)).toHaveLength(0)
    expect(startedAsks).toHaveLength(0)

    const blank = await createScratchCarousel(dana, { brandId: 'b1' })
    expect(blank.ok).toBe(true)
    expect(rows(`select id from carousel`)).toHaveLength(1)
  })
})
