import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
const getServerPostHog = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', () => ({ getServerPostHog }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { getRepliesOverview } = await import('./overview')

beforeEach(() => {
  getServerPostHog.mockReset()
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('u1', 'U', 'u1@example.com', 1), ('u2', 'V', 'u2@example.com', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Mine'), ('b2', 'u2', 'Theirs');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES
      ('a1', 'instagram', '17841400000000001', 'dana.studio'), ('a2', 'tiktok', 'union-dana', 'dana.kim');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c1', 'b1', 'a1', 'instagram', 'active', 'instagram_basic', 'u1', 0),
      ('c2', 'b1', 'a2', 'tiktok', 'active', 'video.list', 'u1', 0),
      ('c3', 'b2', 'a1', 'instagram', 'active', 'instagram_basic', 'u2', 0);
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a3', 'instagram', '17841400000000003', 'dana.old');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c4', 'b1', 'a3', 'instagram', 'disconnected', '', 'u1', 0);
  `)
})

describe('getRepliesOverview', () => {
  it('is not found while the flag is off or unset', async () => {
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect(await getRepliesOverview({ userId: 'u1' }, {})).toEqual({ ok: false, error: 'not_found' })
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: undefined })
    expect(await getRepliesOverview({ userId: 'u1' }, {})).toEqual({ ok: false, error: 'not_found' })
  })

  it('evaluates the PostHog flag with the Glendy user ID and verified email', async () => {
    const evaluateFlags = vi.fn(async (id: string) => ({ getFlag: () => id === 'u1' }))
    getServerPostHog.mockReturnValue({ evaluateFlags })
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    const allowed = await getRepliesOverview({ userId: 'u1' }, {})
    expect(allowed.ok && allowed.accounts.map((a) => a.connectionId)).toEqual(['c1'])
    expect(await getRepliesOverview({ userId: 'u2' }, {})).toEqual({ ok: false, error: 'not_found' })
    for (const id of ['u1', 'u2']) {
      expect(evaluateFlags).toHaveBeenCalledWith(id, { flagKeys: ['comment-auto-reply'], personProperties: { glendy_user_id: id, email: `${id}@example.com` } })
    }
  })

  it('sends PostHog an empty email in place of an unverified one', async () => {
    const evaluateFlags = vi.fn(async () => ({ getFlag: () => false }))
    getServerPostHog.mockReturnValue({ evaluateFlags })
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    harness.current.sqlite.exec(`UPDATE user SET email_verified = 0 WHERE id = 'u1'`)
    await getRepliesOverview({ userId: 'u1' }, {})
    expect(evaluateFlags).toHaveBeenCalledWith('u1', expect.objectContaining({ personProperties: { glendy_user_id: 'u1', email: '' } }))
  })

  it('keeps replies unavailable when PostHog fails or has no boolean result', async () => {
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    const evaluateFlags = vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({ getFlag: () => undefined })
    getServerPostHog.mockReturnValue({ evaluateFlags })
    for (let check = 0; check < 2; check++) {
      expect(await getRepliesOverview({ userId: 'u1' }, {})).toEqual({ ok: false, error: 'not_found' })
    }
  })

  it("lists only the actor's brand's live Instagram accounts", async () => {
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'true' })
    const result = await getRepliesOverview({ userId: 'u1' }, {})
    expect(result.ok && result.accounts.map((a) => a.connectionId)).toEqual(['c1'])
    expect(await getRepliesOverview({ userId: 'u1' }, { brandId: 'b2' })).toEqual({ ok: false, error: 'not_found' })
    expect(getServerPostHog).not.toHaveBeenCalled()
  })
})
