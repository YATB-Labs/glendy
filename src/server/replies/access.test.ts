import type { AddressInfo } from 'node:net'
import { env } from 'cloudflare:workers'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startFakeMeta } from '../../../scripts/fake-meta'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { completeConnect, startConnect } = await import('#/server/social/connect')
const { allowReplies, retryRepliesSubscription } = await import('./access')
const { getRepliesOverview } = await import('./overview')

const server = await startFakeMeta(0)
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
afterAll(() => {
  server.close()
})

const dana = { userId: 'u1' }
const IG_VIEW = ['instagram_basic', 'instagram_manage_insights']
const IG_ALL = [...IG_VIEW, 'instagram_content_publish', 'instagram_manage_comments', 'instagram_manage_messages']
const STUDIO = '17841400123456789'
const control = (path: string) => fetch(new URL(path, origin), { method: 'POST' })
const subscriptions = async () => (await (await fetch(new URL('/__fake/subscriptions', origin))).json()) as Record<string, string>
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

beforeEach(async () => {
  await fetch(new URL('/__fake/subscriptions', origin), { method: 'DELETE' })
  await control('/__fake/subscribed-apps?fail=0')
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1), ('u2', 'Eve', 'eve@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
  `)
  Object.assign(env, {
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 4).toString('base64'),
    BETTER_AUTH_URL: 'https://glendy.test',
    AUTH_LIMITER: { limit: async () => ({ success: true }) },
    ACCOUNT_SYNC: { create: async () => ({}) },
    META_APP_ID: 'app',
    META_APP_SECRET: 'secret',
    META_AUTH_ORIGIN: origin,
    META_GRAPH_ORIGIN: origin,
    META_INSTAGRAM_CONFIG_ID: 'fake-instagram-config',
    META_INSTAGRAM_VIEW_CONFIG_ID: 'fake-instagram-view-config',
    META_INSTAGRAM_PUBLISH_CONFIG_ID: 'fake-instagram-publish-config',
    META_INSTAGRAM_COMMENTS_CONFIG_ID: '',
    META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID: 'fake-instagram-view-comments-config',
    META_INSTAGRAM_PUBLISH_COMMENTS_CONFIG_ID: 'fake-instagram-publish-comments-config',
    META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID: 'fake-instagram-view-publish-comments-config',
    COMMENT_AUTO_REPLY_ENABLED: 'true',
  })
})

/** Consents on the fake Meta dialog for the attempt, sharing @dana.studio with `permissions`, and completes it. */
async function consentAndComplete(authorizeUrl: string, permissions: string[]) {
  const params = new URL(authorizeUrl).searchParams
  const decide = new URL('/__fake/decide', origin)
  decide.search = new URLSearchParams({ redirect_uri: params.get('redirect_uri')!, state: params.get('state')!, instagram: 'studio', continue: '1' }).toString()
  for (const p of permissions) decide.searchParams.append('permission', p)
  const back = new URL((await fetch(decide, { redirect: 'manual' })).headers.get('location')!)
  return completeConnect(dana, { platform: 'instagram', state: back.searchParams.get('state')!, code: back.searchParams.get('code')! })
}

async function connect(features: ('view' | 'publish' | 'replies')[], permissions: string[]) {
  const started = await startConnect(dana, { platform: 'instagram', brandId: 'b1', features })
  if (!started.ok) throw new Error(started.error)
  await consentAndComplete(started.authorizeUrl, permissions)
  return (rows(`SELECT id FROM social_connection`) as { id: string }[])[0].id
}

const state = async () => {
  const result = await getRepliesOverview(dana, {})
  return result.ok ? result.accounts.map((a) => a.replies) : result.error
}

describe('allow replies', () => {
  it('subscribes the account to all three fields once both permissions are granted', async () => {
    await connect(['view', 'replies'], IG_ALL)
    expect((await subscriptions())[STUDIO]).toBe('comments,messages,messaging_postbacks')
    expect(rows(`SELECT replies_subscription_pending AS pending FROM social_connection`)).toEqual([{ pending: null }])
    expect(await state()).toEqual(['on'])
  })

  it('leaves replies off after a partial grant, and never subscribes', async () => {
    await connect(['view', 'replies'], [...IG_VIEW, 'instagram_manage_comments'])
    expect(await state()).toEqual(['off'])
    expect(rows(`SELECT replies_subscription_pending AS pending FROM social_connection`)).toEqual([{ pending: null }])
    expect(await subscriptions()).toEqual({})
  })

  it('records the grant as not yet confirmed in the same write, so a crash before subscribing shows Try again', async () => {
    await control('/__fake/subscribed-apps?fail=1')
    await connect(['view', 'replies'], IG_ALL)
    expect((rows(`SELECT replies_subscription_pending AS pending FROM social_connection`) as { pending: number | null }[])[0].pending).not.toBeNull()
    expect(await subscriptions()).toEqual({})
  })

  it("Try again on a confirmed account changes nothing and doesn't call Meta, and refuses another user's", async () => {
    const id = await connect(['view', 'replies'], IG_ALL)
    await fetch(new URL('/__fake/subscriptions', origin), { method: 'DELETE' })
    await control('/__fake/subscribed-apps?fail=1')
    expect(await retryRepliesSubscription(dana, { brandId: 'b1', connectionId: id })).toEqual({ ok: true, confirmed: true })
    expect(await subscriptions()).toEqual({})
    expect(await state()).toEqual(['on'])
    await control('/__fake/subscribed-apps?fail=0')
    expect(await retryRepliesSubscription({ userId: 'u2' }, { brandId: 'b1', connectionId: id })).toEqual({ ok: false, error: 'not_found' })
  })

  it('keeps the marker when Meta refuses the subscription, and Try again clears it', async () => {
    await control('/__fake/subscribed-apps?fail=1')
    const id = await connect(['view', 'replies'], IG_ALL)
    expect(await state()).toEqual(['pending'])
    expect(await subscriptions()).toEqual({})
    expect(await retryRepliesSubscription(dana, { brandId: 'b1', connectionId: id })).toEqual({ ok: true, confirmed: true })
    expect((await subscriptions())[STUDIO]).toBe('comments,messages,messaging_postbacks')
    expect(await state()).toEqual(['on'])
  })

  it("starts the replies consent from an existing connection, keeping what it has, for the owner only", async () => {
    const id = await connect(['view', 'publish'], IG_ALL)
    expect(await state()).toEqual(['off'])
    const overview = await getRepliesOverview(dana, {})
    expect(overview.ok && overview.accounts[0].allowFeatures).toEqual(['view', 'publish', 'replies'])
    const allowed = await allowReplies(dana, { brandId: 'b1', connectionId: id })
    expect(allowed.ok && new URL(allowed.authorizeUrl).searchParams.get('config_id')).toBe('fake-instagram-view-publish-comments-config')
    expect(await allowReplies({ userId: 'u2' }, { brandId: 'b1', connectionId: id })).toEqual({ ok: false, error: 'not_found' })
    if (allowed.ok) await consentAndComplete(allowed.authorizeUrl, IG_ALL)
    expect(await state()).toEqual(['on'])
    expect(rows(`SELECT feature FROM social_connection_feature ORDER BY feature`)).toEqual([
      { feature: 'publish' },
      { feature: 'replies' },
      { feature: 'view' },
    ])
  })

  it("never asks for more than the connection's features plus replies", async () => {
    const id = await connect(['view', 'publish'], IG_ALL)
    Object.assign(env, { META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID: '' })
    const overview = await getRepliesOverview(dana, {})
    expect(overview.ok && overview.accounts[0].allowFeatures).toBeNull()
    expect(await allowReplies(dana, { brandId: 'b1', connectionId: id })).toEqual({ ok: false, error: 'not_found' })
  })

  it('is not found while the flag is off', async () => {
    const id = await connect(['view', 'replies'], IG_ALL)
    const viewOnly = await startConnect(dana, { platform: 'instagram', brandId: 'b1', returnTo: 'replies', features: ['view'] })
    expect(viewOnly.ok).toBe(true)
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect(await retryRepliesSubscription(dana, { brandId: 'b1', connectionId: id })).toEqual({ ok: false, error: 'not_found' })
    expect(await allowReplies(dana, { brandId: 'b1', connectionId: id })).toEqual({ ok: false, error: 'not_found' })
    expect(await getRepliesOverview(dana, {})).toEqual({ ok: false, error: 'not_found' })
    // Even without replies, a connect that would come back to /replies has nowhere to land.
    expect(await startConnect(dana, { platform: 'instagram', brandId: 'b1', returnTo: 'replies', features: ['view'] })).toEqual({
      ok: false,
      error: 'not_found',
    })
  })
})
