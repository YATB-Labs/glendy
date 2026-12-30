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

const captured = vi.hoisted(() => vi.fn())
// Who has the flag `key` on in PostHog. Null: this deployment has no PostHog.
const posthog = vi.hoisted(() => ({ key: 'comment-auto-reply', flagged: null as string[] | null }))
vi.mock('#/server/posthog', async (original) => ({
  ...(await original<object>()),
  captureUserEvent: captured,
  getServerPostHog: () =>
    posthog.flagged && { evaluateFlags: async (userId: string) => ({ getFlag: (key: string) => key === posthog.key && posthog.flagged?.includes(userId) }) },
}))

const { completeConnect, connectOptions, connectStep, startConnect, startSync } = await import('./connect')
const { availableCombos } = await import('./features')
const { listAccounts, setFeature, startReconnect } = await import('./accounts')
const { listPublishTargets } = await import('#/server/publish/jobs')

const server = await startFakeMeta(0)
const origin = `http://localhost:${(server.address() as AddressInfo).port}`
afterAll(() => {
  server.close()
})

const dana = { userId: 'u1' }
const IG_ALL = ['instagram_basic', 'instagram_content_publish', 'instagram_manage_insights', 'instagram_manage_comments', 'instagram_manage_messages']

beforeEach(() => {
  captured.mockClear()
  posthog.key = 'comment-auto-reply'
  posthog.flagged = null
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
    MEDIA: { put: async () => {}, delete: async () => {} },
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
    META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID: 'fake-instagram-view-comments-config',
    META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID: 'fake-instagram-view-publish-comments-config',
    META_PAGES_CONFIG_ID: 'fake-pages-config',
    COMMENT_AUTO_REPLY_ENABLED: 'true',
  })
})

const param = (url: string, key: string) => new URL(url).searchParams.get(key)
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const notFound = { ok: false, error: 'not_found' }

async function start(input: Parameters<typeof startConnect>[1]) {
  const result = await startConnect(dana, input)
  if (!result.ok) throw new Error(result.error)
  return result.authorizeUrl
}

/** Consents on the fake Meta dialog, sharing @dana.studio with `permissions`, and returns the callback's query. */
async function consent(authorizeUrl: string, permissions: string[]) {
  const decide = new URL('/__fake/decide', origin)
  decide.search = new URLSearchParams({ redirect_uri: param(authorizeUrl, 'redirect_uri')!, state: param(authorizeUrl, 'state')!, instagram: 'studio', continue: '1' }).toString()
  for (const p of permissions) decide.searchParams.append('permission', p)
  const back = new URL((await fetch(decide, { redirect: 'manual' })).headers.get('location')!)
  return { state: back.searchParams.get('state')!, code: back.searchParams.get('code')! }
}

async function connectInstagram(features: Parameters<typeof startConnect>[1]['features'], permissions = IG_ALL) {
  const url = await start({ platform: 'instagram', brandId: 'b1', features })
  return completeConnect(dana, { platform: 'instagram', ...(await consent(url, permissions)) })
}
const scopes = () => rows(`SELECT scopes FROM social_connection`)
const features = () => rows(`SELECT feature FROM social_connection_feature ORDER BY feature`).map((r) => (r as { feature: string }).feature)

describe('startConnect', () => {
  it('asks TikTok for exactly the scopes of the features picked, plus what identifies the account', async () => {
    expect(param(await start({ platform: 'tiktok', brandId: 'b1' }), 'scope')).toBe(
      'user.info.basic,user.info.profile,user.info.stats,video.list,video.publish',
    )
    expect(param(await start({ platform: 'tiktok', brandId: 'b1', features: ['view'] }), 'scope')).toBe(
      'user.info.basic,user.info.profile,user.info.stats,video.list',
    )
    expect(param(await start({ platform: 'tiktok', brandId: 'b1', features: ['publish'] }), 'scope')).toBe('user.info.basic,video.publish')
  })

  it("picks each selection's own Instagram configuration, and remembers the selection on the attempt", async () => {
    expect(param(await start({ platform: 'instagram', brandId: 'b1', features: ['view'] }), 'config_id')).toBe('fake-instagram-view-config')
    expect(param(await start({ platform: 'instagram', brandId: 'b1' }), 'config_id')).toBe('fake-instagram-config')
    expect(param(await start({ platform: 'instagram', brandId: 'b1', features: ['view', 'publish', 'replies'] }), 'config_id')).toBe(
      'fake-instagram-view-publish-comments-config',
    )
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['replies', 'view'] })
    expect(param(url, 'config_id')).toBe('fake-instagram-view-comments-config')
    expect(rows(`SELECT feature FROM oauth_state_feature WHERE state = '${param(url, 'state')}' ORDER BY feature`)).toEqual([
      { feature: 'replies' },
      { feature: 'view' },
    ])
  })

  it('never asks for a broader configuration: a selection without its own is not found', async () => {
    // Every Instagram selection includes viewing.
    expect(await startConnect(dana, { platform: 'instagram', brandId: 'b1', features: ['replies'] })).toEqual(notFound)
    expect(await startConnect(dana, { platform: 'instagram', brandId: 'b1', features: ['publish'] })).toEqual(notFound)
    expect(await startConnect(dana, { platform: 'instagram', brandId: 'b1', features: ['publish', 'replies'] })).toEqual(notFound)
    Object.assign(env, { META_INSTAGRAM_VIEW_CONFIG_ID: '' })
    expect(await startConnect(dana, { platform: 'instagram', brandId: 'b1', features: ['view'] })).toEqual(notFound)
  })

  it('treats a selection the platform cannot offer now as not found', async () => {
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect(await startConnect(dana, { platform: 'instagram', brandId: 'b1', features: ['view', 'replies'] })).toEqual(notFound)
    // Pages have one configuration, so one selection.
    expect(await startConnect(dana, { platform: 'facebook', brandId: 'b1', features: ['view'] })).toEqual(notFound)
    expect(param(await start({ platform: 'facebook', brandId: 'b1' }), 'config_id')).toBe('fake-pages-config')
    Object.assign(env, { TIKTOK_PUBLISH_ENABLED: 'false' })
    expect(await startConnect(dana, { platform: 'tiktok', brandId: 'b1', features: ['publish'] })).toEqual(notFound)
    expect(await startConnect({ userId: 'u2' }, { platform: 'tiktok', brandId: 'b1' })).toEqual(notFound)
    await expect(startConnect(dana, { platform: 'tiktok', brandId: 'b1', features: [] })).rejects.toThrow()
  })
})

describe('completeConnect', () => {
  it('records only what was asked for and granted, and the features picked', async () => {
    // The fake grants every permission it is told to; only the ones asked for are recorded.
    expect((await connectInstagram(['view', 'replies'])).ok).toBe(true)
    expect(scopes()).toEqual([{ scopes: 'instagram_basic instagram_manage_insights instagram_manage_comments instagram_manage_messages' }])
    expect(features()).toEqual(['replies', 'view'])
  })

  it('tracks a new account once, and not a reconnect or a refused grant', async () => {
    await connectInstagram(['view'], ['instagram_manage_insights'])
    expect(captured).not.toHaveBeenCalled()
    await connectInstagram(['view'])
    await connectInstagram(['view'])
    expect(captured.mock.calls).toEqual([['u1', { event: 'social_account_connected', properties: { platform: 'instagram', during_onboarding: true } }]])
  })

  it('keeps a partial grant as it is', async () => {
    await connectInstagram(['view', 'publish', 'replies'], ['instagram_basic', 'instagram_manage_insights', 'instagram_manage_comments'])
    expect(scopes()).toEqual([{ scopes: 'instagram_basic instagram_manage_insights instagram_manage_comments' }])
  })

  it('refuses a grant without what identifies the account', async () => {
    expect(await connectInstagram(['view'], ['instagram_manage_insights'])).toEqual({ ok: false, returnTo: 'onboarding', error: 'missing_scope' })
  })

  it('a new selection stores its own grant (flag on) and turns off what was dropped', async () => {
    await connectInstagram(['view', 'publish'])
    expect(await connectInstagram(['view'])).toMatchObject({ ok: true, accounts: [{ outcome: 'already_connected' }] })
    expect(scopes()).toEqual([{ scopes: 'instagram_basic instagram_manage_insights' }])
    expect(features()).toEqual(['view'])
  })

  it('drops replies when the flag went off between the start and the callback', async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view', 'publish', 'replies'] })
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    await completeConnect(dana, { platform: 'instagram', ...(await consent(url, IG_ALL)) })
    expect(scopes()).toEqual([{ scopes: 'instagram_basic instagram_manage_insights instagram_content_publish' }])
    expect(features()).toEqual(['publish', 'view'])
  })

  it('treats a state from before features were recorded as asking for viewing and posting', async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1', features: ['view'] })
    harness.current.sqlite.exec(`DELETE FROM oauth_state_feature`)
    await completeConnect(dana, { platform: 'instagram', ...(await consent(url, IG_ALL)) })
    expect(scopes()).toEqual([{ scopes: 'instagram_basic instagram_manage_insights instagram_content_publish' }])
  })

  it('saves nothing for someone removed from the brand since the start', async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1' })
    harness.current.sqlite.exec(`
      INSERT INTO brand_member (brand_id, user_id, role, created_at) VALUES ('b1', 'u2', 'owner', 1);
      DELETE FROM brand_member WHERE brand_id = 'b1' AND user_id = 'u1';
    `)
    expect(await completeConnect(dana, { platform: 'instagram', ...(await consent(url, IG_ALL)) })).toMatchObject({ ok: false, error: 'expired' })
    expect(rows(`SELECT * FROM social_connection`)).toEqual([])
  })

  it("refuses another user's attempt and a replayed one", async () => {
    const url = await start({ platform: 'instagram', brandId: 'b1' })
    const callback = await consent(url, IG_ALL)
    expect(await completeConnect({ userId: 'u2' }, { platform: 'instagram', ...callback })).toMatchObject({ ok: false, error: 'expired' })
    expect(await completeConnect(dana, { platform: 'instagram', ...callback })).toMatchObject({ ok: false, error: 'expired' })
    expect(rows(`SELECT count(*) AS n FROM oauth_state_feature`)).toEqual([{ n: 0 }])
  })
})

describe('the picker', () => {
  const shown = async () =>
    ((await listAccounts(dana, {})) as { options: { platform: string; combos: string[][] }[] }).options.map((o) => [o.platform, o.combos.length])

  it('ships with comment auto-replies: while the flag is off every platform offers only viewing and posting, so no picker shows', async () => {
    expect(await shown()).toEqual([
      ['tiktok', 3],
      ['instagram', 4],
      ['facebook', 1],
    ])
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect(connectOptions()).toEqual([
      { platform: 'tiktok', combos: [['view', 'publish']], initial: ['view', 'publish'] },
      { platform: 'instagram', combos: [['view', 'publish']], initial: ['view', 'publish'] },
      { platform: 'facebook', combos: [['view', 'publish']], initial: ['view', 'publish'] },
    ])
    expect(await shown()).toEqual([
      ['tiktok', 1],
      ['instagram', 1],
      ['facebook', 1],
    ])
    // Without posting on TikTok, its one selection is viewing.
    Object.assign(env, { TIKTOK_PUBLISH_ENABLED: 'false' })
    expect(connectOptions()[0]).toEqual({ platform: 'tiktok', combos: [['view']], initial: ['view'] })
  })
})

describe('YouTube', () => {
  it('always includes viewing, because a channel no sync refreshes is deleted after 30 days', () => {
    expect(availableCombos('youtube', true)).toEqual([['view'], ['view', 'publish']])
  })

  it('can be connected only by a user whose PostHog flag is on', async () => {
    Object.assign(env, { GOOGLE_CLIENT_ID: 'google', GOOGLE_CLIENT_SECRET: 'secret', YOUTUBE_CONNECT_ENABLED: 'false' })
    harness.current.sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u2', 'Eve')`)
    posthog.key = 'youtube-connect'
    posthog.flagged = ['u1']
    const offered = async (userId: string) => {
      const [step, list] = [await connectStep({ userId }), await listAccounts({ userId }, {})]
      return [step.ok && step.options.some((o) => o.platform === 'youtube'), list.ok && list.platforms.includes('youtube')]
    }
    expect([await offered('u1'), await offered('u2')]).toEqual([[true, true], [false, false]])
    expect(await startConnect(dana, { platform: 'youtube', brandId: 'b1' })).toMatchObject({ ok: true })
    expect(await startConnect({ userId: 'u2' }, { platform: 'youtube', brandId: 'b2' })).toEqual(notFound)
  })
})

describe("onboarding's connect step", () => {
  const offersReplies = async (userId: string) => {
    const step = await connectStep({ userId })
    return step.ok && step.options.some((o) => o.combos.some((c) => c.includes('replies')))
  }

  it('offers comment auto-replies only to a user whose PostHog flag is on', async () => {
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    harness.current.sqlite.exec(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u2', 'Eve')`)
    expect([await offersReplies('u1'), await offersReplies('u2')]).toEqual([false, false])
    posthog.flagged = ['u1']
    expect([await offersReplies('u1'), await offersReplies('u2')]).toEqual([true, false])
  })

  it('says TikTok posts only to private accounts until TikTok audits the app, and needs a brand', async () => {
    Object.assign(env, { TIKTOK_DIRECT_POST_AUDITED: 'false' })
    expect(await connectStep(dana)).toMatchObject({ ok: true, brand: { id: 'b1', name: 'Dana' }, connections: [], tiktokPrivateOnly: true })
    Object.assign(env, { TIKTOK_DIRECT_POST_AUDITED: 'true' })
    expect(await connectStep(dana)).toMatchObject({ ok: true, tiktokPrivateOnly: false })
    expect(await connectStep({ userId: 'u2' })).toEqual({ ok: false, error: 'no_brand' })
  })
})

describe('health and reconnecting', () => {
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

  it("asks for posting on top of the connection's features from /publish, or sends the person to choose", async () => {
    await connectInstagram(['view', 'replies'])
    const targets = async () => {
      const result = await listPublishTargets(dana, { brandId: 'b1' })
      return result.ok && result.targets.map((t) => [t.blocked, t.reconnectFeatures])
    }
    expect(await targets()).toEqual([['missing_scope', ['view', 'replies', 'publish']]])
    Object.assign(env, { META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID: '' })
    expect(await targets()).toEqual([['missing_scope', null]])
  })

  it("asks for the connection's own features again, minus any no longer offered", async () => {
    await connectInstagram(['view', 'replies'])
    const [{ id }] = rows(`SELECT id FROM social_connection`) as { id: string }[]
    const again = await startReconnect(dana, { brandId: 'b1', connectionId: id })
    expect(again.ok && param(again.authorizeUrl, 'config_id')).toBe('fake-instagram-view-comments-config')
    // A feature the platform no longer offers is left out of what Reconnect asks for.
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('t1', 'tiktok', 'union-t1', 'dana.kim');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('ct', 'b1', 't1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list video.publish', 'u1', 0);
      INSERT INTO social_connection_feature (connection_id, feature) VALUES ('ct', 'view'), ('ct', 'publish');
    `)
    Object.assign(env, { TIKTOK_PUBLISH_ENABLED: 'false' })
    const narrowed = await startReconnect(dana, { brandId: 'b1', connectionId: 'ct' })
    expect(narrowed.ok && param(narrowed.authorizeUrl, 'scope')).toBe('user.info.basic,user.info.profile,user.info.stats,video.list')
  })

  it('reconnects with viewing and posting while the picker is off, as before it, whatever the connection picked', async () => {
    await connectInstagram(['view', 'replies'])
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('p1', 'facebook', 'page-1', 'Old Page');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('cp', 'b1', 'p1', 'facebook', 'needs_reauth', 'pages_show_list pages_read_engagement business_management', 'u1', 0);
    `)
    const [{ id }] = rows(`SELECT id FROM social_connection WHERE platform = 'instagram'`) as { id: string }[]
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false', META_INSTAGRAM_VIEW_CONFIG_ID: '' })
    const ig = await startReconnect(dana, { brandId: 'b1', connectionId: id })
    expect(ig.ok && param(ig.authorizeUrl, 'config_id')).toBe('fake-instagram-config')
    // A Page connected before publishing: its own selection (viewing) has no configuration, but Reconnect still works.
    const page = await startReconnect(dana, { brandId: 'b1', connectionId: 'cp' })
    expect(page.ok && param(page.authorizeUrl, 'config_id')).toBe('fake-pages-config')
    const list = await listAccounts(dana, {})
    expect(list.ok && list.accounts.map((a) => [a.platform, a.reconnectable])).toEqual([
      ['instagram', true],
      ['facebook', true],
    ])
    const targets = await listPublishTargets(dana, { brandId: 'b1' })
    expect(targets.ok && targets.targets.map((t) => [t.platform, t.reconnectFeatures])).toEqual([
      ['instagram', ['view', 'publish']],
      ['facebook', ['view', 'publish']],
    ])
  })

  it('refuses a reconnect whose remaining selection has no configuration, and says so on the account', async () => {
    await connectInstagram(['view', 'replies'])
    const [{ id }] = rows(`SELECT id FROM social_connection`) as { id: string }[]
    Object.assign(env, { META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID: '' })
    expect(await startReconnect(dana, { brandId: 'b1', connectionId: id })).toEqual(notFound)
    const list = await listAccounts(dana, {})
    expect(list.ok && list.accounts.map((a) => a.reconnectable)).toEqual([false])
  })

  it('is not found, not an error, when nothing of the selection is offered any more', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('t1', 'tiktok', 'union-t1', 'dana.kim');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('ct', 'b1', 't1', 'tiktok', 'active', 'user.info.basic video.publish', 'u1', 0);
      INSERT INTO social_connection_feature (connection_id, feature) VALUES ('ct', 'publish');
    `)
    Object.assign(env, { TIKTOK_PUBLISH_ENABLED: 'false' })
    expect(await startReconnect(dana, { brandId: 'b1', connectionId: 'ct' })).toEqual(notFound)
  })

  it('asks for explicit features on a connection that lost access', async () => {
    await connectInstagram(['view'])
    const [{ id }] = rows(`SELECT id FROM social_connection`) as { id: string }[]
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'needs_reauth'`)
    const again = await startReconnect(dana, { brandId: 'b1', connectionId: id, features: ['view', 'publish', 'replies'] })
    expect(again.ok && param(again.authorizeUrl, 'config_id')).toBe('fake-instagram-view-publish-comments-config')
  })
})

describe('the access switches', () => {
  const access = async () => {
    const list = await listAccounts(dana, { brandId: 'b1' })
    if (!list.ok) throw new Error(list.error)
    return Object.fromEntries((list.accounts[0].access ?? []).map((a) => [a.feature, `${a.state}:${a.allow}`]))
  }
  const connectionId = () => (rows(`SELECT id FROM social_connection`) as { id: string }[])[0].id
  const set = (feature: 'view' | 'publish' | 'replies', on: boolean) => setFeature(dana, { brandId: 'b1', connectionId: connectionId(), feature, on })

  it('tells picked and granted apart: a declined pick, and the platform trip a missing one takes', async () => {
    await connectInstagram(['view', 'publish'], IG_ALL.filter((p) => p !== 'instagram_content_publish'))
    expect(await access()).toEqual({ view: 'on:null', publish: 'declined:platform', replies: 'ask:platform' })
    const asked = await set('replies', true)
    expect(asked.ok && asked.authorizeUrl && param(asked.authorizeUrl, 'config_id')).toBe('fake-instagram-view-publish-comments-config')
  })

  it('switches a granted feature off and on again in glendy alone, and never switches viewing off on Instagram', async () => {
    await connectInstagram(['view', 'publish'])
    expect(await set('publish', false)).toEqual({ ok: true })
    expect(await access()).toEqual({ view: 'on:null', publish: 'off:local', replies: 'ask:platform' })
    expect(await set('publish', false)).toEqual({ ok: true })
    expect(await set('view', false)).toEqual({ ok: false, error: 'required' })
    expect(await set('publish', true)).toEqual({ ok: true })
    expect(await access()).toEqual({ view: 'on:null', publish: 'on:null', replies: 'ask:platform' })
  })

  const picks = () => (rows(`SELECT feature FROM social_connection_feature ORDER BY feature`) as { feature: string }[]).map((r) => r.feature)

  it('starts a sync when viewing comes back on, and waits for Meta again when replies do', async () => {
    const created: unknown[] = []
    Object.assign(env, { ACCOUNT_SYNC: { create: async (o: unknown) => created.push(o) } })
    await connectInstagram(['view', 'publish', 'replies'])
    created.length = 0
    // A connection from before viewing was required can have it granted but not picked.
    harness.current.sqlite.exec(`DELETE FROM social_connection_feature WHERE feature = 'view'`)
    expect(await set('view', true)).toEqual({ ok: true })
    expect(created).toHaveLength(1)
    expect(await set('replies', false)).toEqual({ ok: true })
    await fetch(new URL('/__fake/subscriptions', origin), { method: 'DELETE' })
    expect(await set('replies', true)).toEqual({ ok: true })
    expect(picks()).toEqual(['publish', 'replies', 'view'])
    // Subscribed at Meta again in the same call, which clears the marker set with the pick.
    expect(Object.keys(await (await fetch(new URL('/__fake/subscriptions', origin))).json())).toHaveLength(1)
    expect(rows(`SELECT replies_subscription_pending AS pending FROM social_connection`)).toEqual([{ pending: null }])
  })

  it("refuses what it can't do: a selection without a configuration, a lost connection, another user's", async () => {
    await connectInstagram(['view', 'publish'])
    Object.assign(env, { META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID: '' })
    expect(await access()).toMatchObject({ replies: 'ask:null' })
    expect(await set('replies', true)).toEqual({ ok: false, error: 'unavailable' })
    expect(await setFeature({ userId: 'u2' }, { brandId: 'b1', connectionId: connectionId(), feature: 'publish', on: false })).toEqual(notFound)
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'needs_reauth'`)
    expect(await set('publish', false)).toEqual(notFound)
    const list = await listAccounts(dana, { brandId: 'b1' })
    expect(list.ok && list.accounts[0].access).toBeNull()
  })

  it('keeps the inferred picks of a connection from before the picker when one changes', async () => {
    await connectInstagram(['view', 'publish'])
    harness.current.sqlite.exec(`DELETE FROM social_connection_feature`)
    expect(await set('publish', false)).toEqual({ ok: true })
    expect(picks()).toEqual(['view'])
  })

  it('never leaves no pick, even when two switches go off at once', async () => {
    await connectInstagram(['view', 'publish', 'replies'])
    // From before viewing was required: two picks, neither of them viewing.
    harness.current.sqlite.exec(`DELETE FROM social_connection_feature WHERE feature = 'view'`)
    const results = await Promise.all([set('publish', false), set('replies', false)])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'last_feature' }])
    expect(picks()).toHaveLength(1)
  })

  it('says which picked feature the platform left out, and /publish offers to allow it, only with the picker on', async () => {
    const unticked = IG_ALL.filter((p) => p !== 'instagram_content_publish')
    expect(await connectInstagram(['view', 'publish'], unticked)).toMatchObject({ ok: true, missing: ['publish'] })
    const targets = await listPublishTargets(dana, { brandId: 'b1' })
    expect(targets.ok && targets.targets.map((t) => [t.blocked, t.access?.state, t.access?.allow])).toEqual([['missing_scope', 'declined', 'platform']])
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect(await connectInstagram(['view', 'publish'], unticked)).toMatchObject({ ok: true, missing: [], on: [] })
    const off = await listPublishTargets(dana, { brandId: 'b1' })
    expect(off.ok && off.targets[0].access).toBeNull()
  })

  it('brings Allow posting back to /publish, with posting granted this time', async () => {
    await connectInstagram(['view', 'publish'], IG_ALL.filter((p) => p !== 'instagram_content_publish'))
    const asked = await setFeature(dana, { brandId: 'b1', connectionId: connectionId(), feature: 'publish', on: true, returnTo: 'publish' })
    if (!asked.ok || !asked.authorizeUrl) throw new Error('expected a trip to Meta')
    const back = await completeConnect(dana, { platform: 'instagram', ...(await consent(asked.authorizeUrl, IG_ALL)) })
    expect(back).toMatchObject({ ok: true, returnTo: 'publish', missing: [], on: ['publish'] })
    // Nothing new the second time.
    expect(await connectInstagram(['view', 'publish'])).toMatchObject({ ok: true, missing: [], on: [] })
    // A connection from before the picker: its inferred picks were on already.
    harness.current.sqlite.exec(`DELETE FROM social_connection_feature`)
    expect(await connectInstagram(['view', 'publish'])).toMatchObject({ ok: true, on: [] })
    // One that lost access had nothing on, and comes back connected.
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'needs_reauth'`)
    expect(await connectInstagram(['view', 'publish'])).toMatchObject({ ok: true, accounts: [{ outcome: 'connected' }], on: ['view', 'publish'] })
    expect(await access()).toMatchObject({ publish: 'on:null' })
  })

  it('is off with the flag: no switches, and switching is not found', async () => {
    await connectInstagram(['view', 'publish'])
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    const list = await listAccounts(dana, { brandId: 'b1' })
    expect(list.ok && list.accounts[0].access).toBeNull()
    expect(await set('publish', false)).toEqual(notFound)
  })
})

describe('startSync', () => {
  const ledger = () => rows(`SELECT trigger, status, error FROM account_sync ORDER BY started_at, rowid`)
  beforeEach(() => {
    harness.current.sqlite.exec(`INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'u-a1', 'ada')`)
  })

  it('records a connect row and starts the instance under its id', async () => {
    const created: { id: string }[] = []
    Object.assign(env, { ACCOUNT_SYNC: { create: async (o: { id: string }) => created.push(o) } })
    await startSync('a1' as never)
    expect(ledger()).toEqual([{ trigger: 'connect', status: 'running', error: null }])
    expect(created.map((c) => c.id)).toEqual(rows(`SELECT id FROM account_sync`).map((r) => r.id))
  })

  it('supersedes a sync already running, so a fresh one starts with the new scopes', async () => {
    harness.current.sqlite.exec(`INSERT INTO account_sync (id, social_account_id, trigger, status, started_at) VALUES ('old', 'a1', 'cron', 'running', 1)`)
    await startSync('a1' as never)
    expect(ledger()).toEqual([
      { trigger: 'cron', status: 'failed', error: 'superseded' },
      { trigger: 'connect', status: 'running', error: null },
    ])
  })

  it('marks the row failed when the instance cannot start, and does not throw', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    Object.assign(env, { ACCOUNT_SYNC: { create: async () => Promise.reject(new Error('down')) } })
    await startSync('a1' as never)
    expect(ledger()).toEqual([{ trigger: 'connect', status: 'failed', error: 'start_failed' }])
  })
})
