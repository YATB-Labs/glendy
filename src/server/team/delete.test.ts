import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SUBSCRIPTION_STATUSES } from '#/lib/billing'
import type { Role } from '#/lib/team'
import { migratedDrizzle } from '#/server/db/test-db'
import type { Platform } from '#/server/social/types'
import { settled } from '#/server/test-workers-env'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle>, revoked: [] as string[], revokeWorks: true }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureServerException: vi.fn(), captureUserEvent: vi.fn() }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('not used')) }))
const revoke = async (token: string) => {
  if (!harness.revokeWorks) throw new Error('platform down')
  harness.revoked.push(token)
}
vi.mock('#/server/social/tiktok', async (original) => ({ ...(await original<object>()), tiktokRevoke: revoke }))
vi.mock('#/server/social/youtube', async (original) => ({ ...(await original<object>()), youtubeRevoke: revoke }))
vi.mock('#/server/social/meta', async (original) => ({ ...(await original<object>()), metaRevoke: revoke }))

const { deleteBrand } = await import('./delete')
const { BrandCleanupWorkflow } = await import('./cleanup-workflow')
const { listBrands, ownedBrand, requireBrand, saveBrand } = await import('#/server/brands')
const { finishConnect } = await import('#/server/social/connections')
const { onboardingStatus } = await import('#/server/onboarding-progress')
const { dispatchDuePosts } = await import('#/server/publish/schedule')

// Studio has two owners, an admin and a member. The member also has a team of their own.
const as = (userId: string) => ({ userId })
const sql = (query: string) => harness.current.sqlite.exec(query)
const rows = (query: string) => harness.current.sqlite.prepare(query).all() as Record<string, unknown>[]
const exists = (id = 'b1') => rows(`SELECT id FROM brand WHERE id = '${id}'`).length === 1
const remove = (userId = 'owner', confirmName = 'Studio', brandId = 'b1') => deleteBrand(as(userId), { brandId, confirmName })
const OK = { ok: true, brandId: 'b1' }

let files: Set<string>
let vectors: string[]
let cleanups: string[]
let published: string[]
let vectorsWork: boolean

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.revoked = []
  harness.revokeWorks = vectorsWork = true
  files = new Set()
  vectors = []
  cleanups = []
  published = []
  sql(`
    INSERT INTO user (id, name, email, email_verified) VALUES ${['owner', 'owner2', 'admin', 'member', 'zed'].map((id) => `('${id}', '${id}', '${id}@x.co', 1)`)};
    INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1', 'owner', 'Studio', 1), ('b2', 'member', 'Mine', 2);
    INSERT INTO brand_member (brand_id, user_id, role, created_at) VALUES ('b1', 'owner2', 'owner', 1), ('b1', 'admin', 'admin', 1), ('b1', 'member', 'member', 1);
  `)
  Object.assign(env, {
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
    BRAND_CLEANUP: { create: async ({ params }: { params: { brandId: string } }) => void cleanups.push(params.brandId) },
    PUBLISH: { create: async ({ id }: { id: string }) => void published.push(id) },
    ACCOUNT_SYNC: { create: async () => {} },
    ASSET_INDEX: {
      deleteByIds: async (ids: string[]) => {
        if (!vectorsWork) throw new Error('Vectorize is down')
        vectors.push(...ids)
      },
    },
    MEDIA: {
      list: async ({ prefix, limit = 1000, cursor = '' }: { prefix: string; limit?: number; cursor?: string }) => {
        const found = [...files].sort().filter((key) => key.startsWith(prefix) && key > cursor)
        const page = found.slice(0, limit)
        return { objects: page.map((key) => ({ key })), truncated: found.length > limit, cursor: page.at(-1) }
      },
      delete: async (keys: string[]) => keys.forEach((key) => files.delete(key)),
    },
  })
})

describe('who can delete a team', () => {
  it.each([
    ['owner', OK],
    ['owner2', OK],
    ['admin', { ok: false, error: 'forbidden' }],
    ['member', { ok: false, error: 'forbidden' }],
    ['zed', { ok: false, error: 'not_found' }],
  ])('%s', async (userId, answer) => {
    expect(await remove(userId)).toEqual(answer)
    expect(exists()).toBe(!answer.ok)
    expect(cleanups).toEqual(answer.ok ? ['b1'] : [])
  })

  it('needs the name, and answers not_found the second time', async () => {
    for (const name of ['', 'studio', 'Studio 2']) expect(await remove('owner', name)).toEqual({ ok: false, error: 'name_mismatch' })
    expect(exists()).toBe(true)
    expect(await remove('owner', ' Studio ')).toEqual(OK)
    await settled()
    expect(await remove()).toEqual({ ok: false, error: 'not_found' })
  })

  it('takes the name as a page shows it: one space for two, and none of the marks around it', async () => {
    sql(`UPDATE brand SET name = 'North  Studio' WHERE id = 'b1'`)
    expect(await remove('owner', '\u2068North Studio\u2069')).toEqual(OK)
  })

  // Another request gets in after the checks passed, while the cleanup is being started.
  it.each([
    ['they stop being an owner', `UPDATE brand_member SET role = 'admin' WHERE brand_id = 'b1' AND user_id = 'owner'`, 'forbidden'],
    ['someone starts a plan', plan('active'), 'active_subscription'],
    ['an admin renames it', `UPDATE brand SET name = 'North' WHERE id = 'b1'`, 'name_mismatch'],
    ['another owner deletes it', `DELETE FROM brand WHERE id = 'b1'`, 'not_found'],
  ])('checks again before it deletes: %s', async (_, change, error) => {
    await connect('dana')
    env.BRAND_CLEANUP.create = async () => sql(change) as never
    expect(await remove()).toEqual({ ok: false, error })
    expect(exists()).toBe(error !== 'not_found')
    await settled()
    expect(harness.revoked).toEqual([])
  })

  it('keeps the team when the cleanup can’t start, so no file is left without one', async () => {
    env.BRAND_CLEANUP.create = async () => Promise.reject(new Error('Workflows is down'))
    await expect(remove()).rejects.toThrow('Workflows is down')
    expect(exists()).toBe(true)
  })
})

function plan(status: string, canceling = false) {
  return `INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, cancel_at_period_end, stripe_synced_at)
    VALUES ('sub_${status}', 'b1', 'owner', 'cus_1', '${status}', ${Number(canceling)}, 1)`
}

describe('a paid plan', () => {
  // [status, blocks, blocks once it is set to end with its period]
  const CASES = { incomplete: [true, true], incomplete_expired: [false, false], trialing: [true, false], active: [true, false], past_due: [true, true], canceled: [false, false], unpaid: [true, true], paused: [true, true] } as const

  it.each(SUBSCRIPTION_STATUSES.flatMap((status) => [false, true].map((canceling) => [status, canceling, CASES[status][Number(canceling)]] as const)))(
    '%s, set to end: %s, blocks: %s',
    async (status, canceling, blocks) => {
      sql(plan(status, canceling))
      expect(await remove()).toEqual(blocks ? { ok: false, error: 'active_subscription' } : OK)
      expect(exists()).toBe(blocks)
    },
  )
})

describe('a plan that changed at Stripe a moment ago', () => {
  const stripeAnswers = (status: number, subscription: object) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(subscription, { status }))
  const subscription = (cancel_at_period_end: boolean) => ({
    id: 'sub_active', customer: 'cus_1', status: 'active', livemode: false, cancel_at_period_end,
    items: { data: [{ id: 'si_1', quantity: 1, price: { id: 'price_1', currency: 'usd', unit_amount: 2000, recurring: { interval: 'month' } } }] },
  })
  beforeEach(() => void Object.assign(env, { BILLING_ENABLED: 'true', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_CALL_PLAN_PRICE_ID: 'price_1' }))
  afterEach(() => {
    vi.restoreAllMocks()
    Object.assign(env, { BILLING_ENABLED: 'false' })
  })

  it.each([
    ['resumed: blocks', true, 200, subscription(false), { ok: false, error: 'active_subscription' }],
    ['cancelled: doesn’t block', false, 200, subscription(true), OK],
    ['resumed at a price this app doesn’t know: blocks', true, 200, { ...subscription(false), items: { data: [] } }, { ok: false, error: 'plan_unknown' }],
    ['Stripe doesn’t answer: blocks', true, 500, {}, { ok: false, error: 'plan_unknown' }],
  ])('%s', async (_, cancelingHere, status, answer, result) => {
    sql(plan('active', cancelingHere))
    stripeAnswers(status, answer)
    expect(await remove()).toEqual(result)
    expect(exists()).toBe(!result.ok)
  })
})

describe('what goes with it', () => {
  /** Tables with a brand_id that outlive the brand: what Stripe charged and what was used. */
  const KEPT = ['agent_call_limit_alert', 'agent_call_period_usage', 'agent_call_subscription', 'agent_call_weekly_alert', 'agent_call_weekly_usage', 'image_generation', 'wallet_ledger', 'wallet_topup']

  it('is every table with a brand_id, but for the payment and usage records', () => {
    const tables = rows(`SELECT m.name FROM sqlite_master m, pragma_table_info(m.name) c WHERE m.type = 'table' AND c.name = 'brand_id' ORDER BY m.name`).map((r) => r.name as string)
    const cascades = (table: string) => rows(`SELECT 1 FROM pragma_foreign_key_list('${table}') WHERE "from" = 'brand_id' AND on_delete = 'CASCADE'`).length > 0
    expect(tables.filter((table) => !cascades(table))).toEqual(KEPT)
  })

  it('keeps the payment records, and touches no other team', async () => {
    sql(plan('canceled'))
    sql(`INSERT INTO wallet_ledger (reference_id, entry_type, brand_id, user_id, amount_micros, created_at) SELECT 't1', code, 'b1', 'owner', 5000000, 1 FROM wallet_entry_type LIMIT 1`)
    expect(await remove()).toEqual(OK)
    expect(rows(`SELECT brand_id FROM agent_call_subscription UNION ALL SELECT brand_id FROM wallet_ledger`)).toEqual([{ brand_id: 'b1' }, { brand_id: 'b1' }])
    expect(rows('SELECT brand_id, user_id, role FROM brand_member')).toEqual([{ brand_id: 'b2', user_id: 'member', role: 'owner' }])
    expect(rows('PRAGMA foreign_key_check')).toEqual([])
  })

  it('never sends a scheduled post', async () => {
    const accountId = await connect('dana')
    const schedule = (brandId: string) =>
      sql(`
        INSERT INTO publish_post (id, brand_id, source, caption, created_by_user_id, scheduled_at) SELECT 'p-${brandId}', '${brandId}', code, '', 'member', 1 FROM post_source LIMIT 1;
        INSERT INTO publish_job (id, post_id, brand_id, created_by_user_id, social_account_id, platform, caption, settings, status) VALUES ('j-${brandId}', 'p-${brandId}', '${brandId}', 'member', '${accountId}', 'tiktok', '', '{}', 'scheduled');
      `)
    schedule('b1')
    schedule('b2')
    expect(await remove()).toEqual(OK)
    await dispatchDuePosts()
    expect(published.map((id) => id.slice(0, 4))).toEqual(['j-b2'])
  })
})

/** Connects an account to a team and returns the account's id. */
async function connect(account: string, { platform = 'tiktok', brandId = 'b1', userId = 'owner', token = `tok-${account}-${brandId}` }: { platform?: Platform; brandId?: string; userId?: string; token?: string } = {}) {
  await finishConnect({
    userId,
    brandId,
    platform,
    profile: { platformAccountId: account, appUserId: null, handle: account, displayName: account, avatarUrl: null, bio: null, profileUrl: null, isVerified: null, followerCount: null, followingCount: null, likesCount: null, postCount: null },
    grant: { tokens: { accessToken: token, accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null }, scopes: ['user.info.basic'] },
    features: ['view'],
  })
  return rows(`SELECT id FROM social_account WHERE platform_account_id = '${account}'`)[0].id as string
}

describe('connected accounts', () => {
  it('are revoked once for each grant, but not one another team depends on', async () => {
    await connect('dana')
    // One Meta login covers both, so disconnecting either alone would keep the grant.
    await connect('dana.ig', { platform: 'instagram', token: 'meta-login' })
    await connect('dana.page', { platform: 'facebook', token: 'meta-login' })
    await connect('dana.one', { platform: 'youtube' })
    await connect('dana.two', { platform: 'youtube' })
    await connect('shared')
    await connect('shared', { brandId: 'b2', userId: 'member' })
    expect(await remove()).toEqual(OK)
    await settled()
    expect(harness.revoked.sort()).toEqual(['meta-login', 'tok-dana-b1', 'tok-dana.one-b1', 'tok-dana.two-b1'])
    expect(rows('SELECT brand_id FROM social_connection JOIN connection_token ON connection_id = id')).toEqual([{ brand_id: 'b2' }])
  })

  it('go also when a platform is down or a token can’t be read', async () => {
    await connect('dana')
    await connect('dana.ig', { platform: 'instagram' })
    sql(`UPDATE connection_token SET access_token = 'broken' WHERE connection_id = (SELECT id FROM social_connection WHERE platform = 'instagram')`)
    harness.revokeWorks = false
    expect(await remove()).toEqual(OK)
    expect(rows('SELECT * FROM connection_token')).toEqual([])
  })
})

describe('where its people land', () => {
  it('is another team of theirs, in the app and over MCP', async () => {
    sql(`INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('c', 'agent', '[]')`)
    sql(`INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at, active_brand_id)
      VALUES ('g1', 'member', 'c', 'h', 's', 'r', 'a', 1, 'r', 1, 'b1')`)
    expect(await remove()).toEqual(OK)
    const stale = { userId: 'member', activeBrandId: 'b1' }
    expect(await ownedBrand(stale)).toMatchObject({ id: 'b2' })
    expect(await listBrands(stale)).toMatchObject({ brands: [{ id: 'b2', active: true }] })
    expect(await requireBrand('member', 'b1')).toBeUndefined()
    expect(rows('SELECT active_brand_id FROM mcp_oauth_grant')).toEqual([{ active_brand_id: null }])
  })

  it('is the step that makes a team when it was their only one', async () => {
    sql(`INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('owner', 'O', 'creator', 5), ('admin', 'A', 'creator', 5)`)
    const finished = { finished: true }
    expect(await onboardingStatus(as('owner'))).toMatchObject(finished)
    expect(await remove()).toEqual(OK)
    for (const userId of ['owner', 'admin']) {
      expect(await listBrands(as(userId))).toEqual({ ok: true, brands: [] })
      expect(await onboardingStatus(as(userId))).toMatchObject({ resume: 'brand' })
    }
    // The old name is free again.
    expect(await saveBrand(as('owner'), { name: 'Studio' })).toEqual({ ok: true })
    expect(await listBrands(as('owner'))).toMatchObject({ brands: [{ name: 'Studio', role: 'owner' satisfies Role, active: true }] })
    expect(await onboardingStatus(as('owner'))).toMatchObject(finished)
  })
})

describe('BrandCleanupWorkflow', () => {
  const slept: string[] = []
  const run = (whileRunning = () => {}) => {
    const step = {
      do: async (_name: string, _retry: unknown, fn: () => Promise<unknown>) => fn(),
      sleep: async (name: string) => {
        slept.push(name)
        if (name === 'running work') whileRunning()
      },
    }
    return new BrandCleanupWorkflow({} as never, {} as never).run({ payload: { brandId: 'b1' } } as never, step as never)
  }
  const image = (id: string, status: string) =>
    sql(`INSERT INTO image_generation (id, user_id, brand_id, prompt, settings, reference_asset_ids, asset_id, status, hold_micros, created_at) VALUES ('${id}', 'owner', 'b1', 'a secret launch', '{}', '["as_1"]', 'as_9', '${status}', 1, 1)`)

  beforeEach(() => {
    files = new Set(['brands/b1/library/as_1', 'brands/b1/library/as_1.small.webp', 'brands/b1/library/as_1.storyboard/1.jpg', 'brands/b1/videos/v/file', 'staging/b1/x', 'brands/b10/library/as_2', 'accounts/a/avatar'])
    for (let i = 0; i < 150; i++) files.add(`brands/b1/library/up_${i}`)
  })
  const LEFT = ['brands/b10/library/as_2', 'accounts/a/avatar']

  it('does nothing while the team is there', async () => {
    const before = files.size
    expect(await run()).toEqual({ status: 'skipped' })
    expect(files.size).toBe(before)
  })

  it('deletes the team’s files, vectors and prompts, and what running work saved after that', async () => {
    image('i1', 'ready')
    image('i2', 'generating')
    sql(`DELETE FROM brand WHERE id = 'b1'`)
    const prompts = () => rows('SELECT id FROM image_generation WHERE prompt <> \'\' ').map((r) => r.id)
    let atWait: unknown
    expect(
      await run(() => {
        atWait = [[...files], prompts()]
        files.add('brands/b1/media/late')
        sql(`UPDATE image_generation SET status = 'failed' WHERE id = 'i2'`)
      }),
    ).toEqual({ status: 'deleted' })
    expect(atWait).toEqual([LEFT, ['i2']])
    expect([...files]).toEqual(LEFT)
    expect([...new Set(vectors)].sort()).toEqual(['as_1', ...Array.from({ length: 150 }, (_, i) => `up_${i}`)].sort())
    expect(prompts()).toEqual([])
  })

  it('deletes the files when the search index is down, and its vectors a day later', async () => {
    vectorsWork = false
    sql(`DELETE FROM brand WHERE id = 'b1'`)
    let atWait: unknown
    expect(
      await run(() => {
        atWait = [[...files], vectors.length]
        vectorsWork = true
      }),
    ).toEqual({ status: 'deleted' })
    expect(atWait).toEqual([LEFT, 0])
    expect(vectors).toHaveLength(151)
  })
})
