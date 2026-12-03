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

const { completeConnect, startConnect } = await import('./connect')
const { listAccounts, startReconnect } = await import('./accounts')
const { listPublishTargets } = await import('#/server/publish/jobs')

const server = await startFakeMeta(0)
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
afterAll(() => {
  server.close()
})

const dana = { userId: 'u1' }
const IG_ALL = ['instagram_basic', 'instagram_content_publish', 'instagram_manage_insights', 'instagram_manage_comments', 'instagram_manage_messages']

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'Dana', 'dana@example.com', 1), ('u2', 'Eve', 'eve@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
  `)
  Object.assign(env, {
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
    BETTER_AUTH_URL: 'https://glendy.test',
    AUTH_LIMITER: { limit: async () => ({ success: true }) },
    ACCOUNT_SYNC: { create: async () => ({}) },
    TIKTOK_CLIENT_KEY: 'key',
    TIKTOK_CLIENT_SECRET: 'secret',
    TIKTOK_AUTH_ORIGIN: 'https://tiktok.test',
    TIKTOK_PUBLISH_ENABLED: 'true',
    META_APP_ID: 'app',
    META_APP_SECRET: 'secret',
    META_AUTH_ORIGIN: origin,
    META_GRAPH_ORIGIN: origin,
    META_INSTAGRAM_CONFIG_ID: 'fake-instagram-config',
    META_INSTAGRAM_VIEW_CONFIG_ID: 'fake-instagram-view-config',
    META_INSTAGRAM_REPLIES_CONFIG_ID: 'fake-instagram-replies-config',
    META_INSTAGRAM_REPLIES_VIEW_CONFIG_ID: 'fake-instagram-replies-view-config',
    META_PAGES_CONFIG_ID: 'fake-pages-config',
    META_PAGES_VIEW_CONFIG_ID: '',
    COMMENT_AUTO_REPLY_ENABLED: 'true',
  })
})

const param = (url: string, key: string) => new URL(url).searchParams.get(key)
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

async function start(input: Parameters<typeof startConnect>[1]) {
  const result = await startConnect(dana, input)
  if (!result.ok) throw new Error(result.error)
  return result.authorizeUrl
}

/** Consents on the fake Meta dialog, sharing @dana.studio with `permissions`, and returns the callback's query. */
async function consent(authorizeUrl: string, permissions: string[]) {
  const decide = new URL('/__fake/decide', origin)
  decide.search = new URLSearchParams({ redirect_uri: param(authorizeUrl, 'redirect_uri')!, state: param(authorizeUrl, 'state')!, instagram: 'studio' }).toString()
  for (const p of permissions) decide.searchParams.append('permission', p)
  const back = new URL((await fetch(decide, { redirect: 'manual' })).headers.get('location')!)
  return { state: back.searchParams.get('state')!, code: back.searchParams.get('code')! }
}

describe('startConnect', () => {
  it('asks TikTok for the scopes of the features picked, view always included', async () => {
    expect(param(await start({ platform: 'tiktok', brandId: 'b1' }), 'scope')).toBe(
      'user.info.basic,user.info.profile,user.info.stats,video.list,video.publish,video.upload',
    )
    expect(param(await start({ platform: 'tiktok', brandId: 'b1', features: ['view'] }), 'scope')).toBe(
      'user.info.basic,user.info.profile,user.info.stats,video.list',
    )
    expect(param(await start({ platform: 'tiktok', brandId: 'b1', features: [] }), 'scope')).toBe(
      'user.info.basic,user.info.profile,user.info.stats,video.list',
    )
  })

  it('picks the Meta configuration for the selection and remembers the selection on the attempt', async () => {
    expect(param(await start({ platform: 'instagram', brandId: 'b1', features: ['view'] }), 'config_id')).toBe('fake-instagram-view-config')
    expect(param(await start({ platform: 'instagram', brandId: 'b1' }), 'config_id')).toBe('fake-instagram-config')
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view', 'replies'] })
    expect(param(url, 'config_id')).toBe('fake-instagram-replies-view-config')
    expect(rows(`SELECT feature FROM oauth_state_feature WHERE state = '${param(url, 'state')}' ORDER BY feature`)).toEqual([
      { feature: 'replies' },
      { feature: 'view' },
    ])
  })

  it('treats a feature the platform cannot offer now as not found', async () => {
    const replies = { platform: 'instagram' as const, brandId: 'b1', features: ['view' as const, 'replies' as const] }
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect(await startConnect(dana, replies)).toEqual({ ok: false, error: 'not_found' })
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'true', META_INSTAGRAM_REPLIES_CONFIG_ID: '' })
    expect(await startConnect(dana, replies)).toEqual({ ok: false, error: 'not_found' })
    expect(await startConnect(dana, { platform: 'facebook', brandId: 'b1', features: ['replies'] })).toEqual({ ok: false, error: 'not_found' })
    Object.assign(env, { TIKTOK_PUBLISH_ENABLED: 'false' })
    expect(await startConnect(dana, { platform: 'tiktok', brandId: 'b1', features: ['publish'] })).toEqual({ ok: false, error: 'not_found' })
    expect(await startConnect({ userId: 'u2' }, { platform: 'tiktok', brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('completeConnect', () => {
  it('records only what was asked for and granted, and the features picked', async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view', 'replies'] })
    // The replies configuration also holds posting here: it is granted, but not asked for, so not recorded.
    const result = await completeConnect(dana, { platform: 'instagram', ...(await consent(url, IG_ALL)) })
    expect(result.ok).toBe(true)
    expect(rows(`SELECT scopes FROM social_connection`)).toEqual([
      { scopes: 'instagram_basic instagram_manage_insights instagram_manage_comments instagram_manage_messages' },
    ])
    expect(rows(`SELECT feature FROM social_connection_feature ORDER BY feature`)).toEqual([{ feature: 'replies' }, { feature: 'view' }])
  })

  it('keeps a partial grant as it is', async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view', 'publish', 'replies'] })
    await completeConnect(dana, { platform: 'instagram', ...(await consent(url, ['instagram_basic', 'instagram_manage_insights', 'instagram_manage_comments'])) })
    expect(rows(`SELECT scopes FROM social_connection`)).toEqual([{ scopes: 'instagram_basic instagram_manage_insights instagram_manage_comments' }])
  })

  it('refuses a grant without what viewing needs', async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view'] })
    const result = await completeConnect(dana, { platform: 'instagram', ...(await consent(url, ['instagram_basic'])) })
    expect(result).toEqual({ ok: false, returnTo: 'onboarding', error: 'missing_scope' })
  })

  it('drops replies when the flag went off between the start and the callback', async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view', 'publish', 'replies'] })
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    await completeConnect(dana, { platform: 'instagram', ...(await consent(url, IG_ALL)) })
    expect(rows(`SELECT scopes FROM social_connection`)).toEqual([{ scopes: 'instagram_basic instagram_manage_insights instagram_content_publish' }])
    expect(rows(`SELECT feature FROM social_connection_feature ORDER BY feature`)).toEqual([{ feature: 'publish' }, { feature: 'view' }])
  })

  it('treats a state from before features were recorded as asking for everything but replies', async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view'] })
    harness.current.sqlite.exec(`DELETE FROM oauth_state_feature`)
    await completeConnect(dana, { platform: 'instagram', ...(await consent(url, IG_ALL)) })
    expect(rows(`SELECT scopes FROM social_connection`)).toEqual([{ scopes: 'instagram_basic instagram_manage_insights instagram_content_publish' }])
  })

  it("refuses another user's attempt and a replayed one", async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1' })
    const callback = await consent(url, IG_ALL)
    expect(await completeConnect({ userId: 'u2' }, { platform: 'instagram', ...callback })).toMatchObject({ ok: false, error: 'expired' })
    expect(await completeConnect(dana, { platform: 'instagram', ...callback })).toMatchObject({ ok: false, error: 'expired' })
    expect(rows(`SELECT count(*) AS n FROM oauth_state_feature`)).toEqual([{ n: 0 }])
  })
})

describe('health and reconnecting to post', () => {
  it('does not count a feature the platform no longer offers as missing', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('t1', 'tiktok', 'union-t1', 'dana.kim');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('ct', 'b1', 't1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u1', 0);
      INSERT INTO social_connection_feature (connection_id, feature) VALUES ('ct', 'view'), ('ct', 'publish');
    `)
    const health = async () => ((await listAccounts(dana, {})) as { accounts: { health: string }[] }).accounts[0].health
    expect(await health()).toBe('missing_scopes')
    Object.assign(env, { TIKTOK_PUBLISH_ENABLED: 'false' })
    expect(await health()).toBe('ok')
  })

  it("asks for posting on top of the connection's features, so reconnecting from /publish keeps replies", async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view', 'replies'] })
    await completeConnect(dana, { platform: 'instagram', ...(await consent(url, IG_ALL)) })
    const result = await listPublishTargets(dana, { brandId: 'b1' })
    expect(result.ok && result.targets.map((t) => [t.blocked, t.reconnectFeatures])).toEqual([['missing_scope', ['view', 'publish', 'replies']]])
  })
})

describe('startReconnect', () => {
  it('asks for explicit features on a connection that lost access', async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view'] })
    await completeConnect(dana, { platform: 'instagram', ...(await consent(url, IG_ALL)) })
    const [{ id }] = rows(`SELECT id FROM social_connection`) as { id: string }[]
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'needs_reauth'`)
    const again = await startReconnect(dana, { brandId: 'b1', connectionId: id, features: ['view', 'publish', 'replies'] })
    expect(again.ok && param(again.authorizeUrl, 'config_id')).toBe('fake-instagram-replies-config')
    const state = again.ok ? param(again.authorizeUrl, 'state') : ''
    expect(rows(`SELECT feature FROM oauth_state_feature WHERE state = '${state}' ORDER BY feature`)).toEqual([
      { feature: 'publish' },
      { feature: 'replies' },
      { feature: 'view' },
    ])
  })

  it("asks for the connection's own features again, minus any no longer offered", async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view', 'replies'] })
    await completeConnect(dana, { platform: 'instagram', ...(await consent(url, IG_ALL)) })
    const [{ id }] = rows(`SELECT id FROM social_connection`) as { id: string }[]
    const again = await startReconnect(dana, { brandId: 'b1', connectionId: id })
    expect(again.ok && param(again.authorizeUrl, 'config_id')).toBe('fake-instagram-replies-view-config')
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    const off = await startReconnect(dana, { brandId: 'b1', connectionId: id })
    expect(off.ok && param(off.authorizeUrl, 'config_id')).toBe('fake-instagram-view-config')
  })
})
