import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ROLES, type Role } from '#/lib/team'
import { applyMigrations, migratedDb, migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureServerException: vi.fn(), captureUserEvent: vi.fn() }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('not used')) }))
vi.mock('#/server/carousel/browser', () => ({ screenshotPages: async () => [] }))

const { changeMemberRole, listMembers, removeMember, transferBrand } = await import('./members')
const { acceptInvite, declineInvite, inviteMembers, listInvites, listMyInvites, previewInvite, resendInvite, revokeInvite } = await import('./invites')
const { getBrandKit, listBrands, renameBrand, saveBrand } = await import('#/server/brands')
const { setActiveBrand } = await import('#/server/mcp/oauth')
const { executeMcpTool } = await import('#/server/mcp/tools')

// b1 has two owners, two admins and two members. Zed is in no team, and Eve only in her own.
const PEOPLE = ['owner', 'owner2', 'admin', 'admin2', 'member', 'member2', 'zed', 'eve']
const as = (userId: string) => ({ userId })
const DAY = 86_400_000
let mail: { to: string; text: string }[]
let mailWorks: boolean
let mayMail: boolean
const sql = (query: string) => harness.current.sqlite.exec(query)
const roleOf = (userId: string) => (harness.current.sqlite.prepare(`SELECT role FROM brand_member WHERE brand_id = 'b1' AND user_id = ?`).get(userId) as { role: Role } | undefined)?.role
const lastToken = () => /token=([\w-]+)/.exec(mail.at(-1)!.text)![1]

beforeEach(() => {
  mail = []
  mailWorks = mayMail = true
  harness.current = migratedDrizzle()
  sql(`
    INSERT INTO user (id, name, email, email_verified) VALUES ${PEOPLE.map((id) => `('${id}', '${id}', '${id}@x.co', 1)`)};
    INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1', 'owner', 'Studio', 1), ('b2', 'eve', 'Eve', 2);
    INSERT INTO brand_member (brand_id, user_id, role, created_at) VALUES
      ('b1', 'owner2', 'owner', 2), ('b1', 'admin', 'admin', 3), ('b1', 'admin2', 'admin', 4), ('b1', 'member', 'member', 5), ('b1', 'member2', 'member', 6);
  `)
  Object.assign(env, {
    BETTER_AUTH_URL: 'https://glendy.test',
    EMAIL_FROM: 'hi@glendy.test',
    AUTH_LIMITER: { limit: async () => ({ success: mayMail }) },
    EMAIL: {
      send: async (message: { to: string; text: string }) => {
        if (!mailWorks) throw new Error('mail is down')
        mail.push(message)
      },
    },
  })
})

async function invite(email: string, role: Role = 'member', by = 'owner') {
  const result = await inviteMembers(as(by), { brandId: 'b1', emails: [email], role })
  if (!result.ok || !result.results[0].ok) throw new Error('not invited')
  return { inviteId: result.results[0].inviteId, token: lastToken() }
}

describe('who may do what', () => {
  // [actor, the role someone has, the role they get]
  const allowed = (actor: Role, from: Role, to: Role) => actor === 'owner' || (actor === 'admin' && from !== 'owner' && to !== 'owner')
  const cases = ROLES.flatMap((actor) => ROLES.flatMap((from) => ROLES.map((to) => [actor, from, to] as const)))

  it.each(cases)('%s changes %s to %s', async (actor, from, to) => {
    const result = await changeMemberRole(as(actor), { brandId: 'b1', userId: `${from}2`, role: to })
    expect(result).toEqual(allowed(actor, from, to) ? { ok: true, userId: `${from}2`, role: to } : { ok: false, error: 'forbidden' })
    expect(roleOf(`${from}2`)).toBe(allowed(actor, from, to) ? to : from)
  })

  it.each(ROLES.flatMap((actor) => ROLES.map((role) => [actor, role] as const)))('%s removes, invites, resends and revokes %s', async (actor, role) => {
    const may = allowed(actor, role, role)
    const { inviteId } = await invite('new@x.co', role)
    const forbidden = { ok: false, error: 'forbidden' }
    expect(await removeMember(as(actor), { brandId: 'b1', userId: `${role}2` })).toEqual(may ? { ok: true, userId: `${role}2` } : forbidden)
    expect(await inviteMembers(as(actor), { brandId: 'b1', emails: ['more@x.co'], role })).toMatchObject(may ? { ok: true, results: [{ ok: true }] } : forbidden)
    expect(await resendInvite(as(actor), { inviteId })).toMatchObject(may ? { ok: true } : forbidden)
    expect(await revokeInvite(as(actor), { inviteId })).toEqual(may ? { ok: true, inviteId } : forbidden)
    expect((await listInvites(as(actor), { brandId: 'b1' })).ok).toBe(actor !== 'member')
    expect(await listMembers(as(actor), { brandId: 'b1' })).toMatchObject({ ok: true, role: actor })
  })

  it('shows nothing to someone outside the team', async () => {
    const { inviteId } = await invite('new@x.co')
    for (const answer of [
      listMembers(as('eve'), { brandId: 'b1' }),
      listInvites(as('eve'), { brandId: 'b1' }),
      inviteMembers(as('eve'), { brandId: 'b1', emails: ['eve@x.co'] }),
      changeMemberRole(as('eve'), { brandId: 'b1', userId: 'member', role: 'admin' }),
      removeMember(as('eve'), { brandId: 'b1', userId: 'member' }),
      resendInvite(as('eve'), { inviteId }),
      revokeInvite(as('eve'), { inviteId }),
      acceptInvite(as('eve'), { inviteId }),
      declineInvite(as('eve'), { inviteId }),
    ])
      expect(await answer).toEqual({ ok: false, error: 'not_found' })
  })

  it('takes access away with the next request, and lets anyone leave', async () => {
    expect((await getBrandKit(as('member'), { brandId: 'b1' })).ok).toBe(true)
    expect(await removeMember(as('member'), { brandId: 'b1', userId: 'member' })).toEqual({ ok: true, userId: 'member' })
    expect(await getBrandKit(as('member'), { brandId: 'b1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await removeMember(as('owner'), { brandId: 'b1', userId: 'member' })).toEqual({ ok: false, error: 'member_not_found' })
  })
})

describe('renaming a team', () => {
  const nameOf = (id = 'b1') => (harness.current.sqlite.prepare('SELECT name FROM brand WHERE id = ?').get(id) as { name: string }).name
  const rename = (userId: string, name: string, brandId = 'b1') => renameBrand(as(userId), { brandId, name })

  it.each(ROLES)('lets an owner and an admin rename it, and not a member: %s', async (role) => {
    const may = role !== 'member'
    expect(await rename(role, '  New name ')).toEqual(may ? { ok: true, brandId: 'b1', name: 'New name' } : { ok: false, error: 'forbidden' })
    expect(nameOf()).toBe(may ? 'New name' : 'Studio')
  })

  it('finds no brand for someone outside it', async () => {
    for (const [userId, brandId] of [['zed', 'b1'], ['eve', 'b1'], ['owner', 'b2']]) expect(await rename(userId, 'Mine', brandId)).toEqual({ ok: false, error: 'not_found' })
    expect([nameOf(), nameOf('b2')]).toEqual(['Studio', 'Eve'])
  })

  it('takes 1 to 80 characters', async () => {
    for (const name of ['', '   ', 'a'.repeat(81)]) await expect(rename('owner', name)).rejects.toThrow()
    expect(nameOf()).toBe('Studio')
    expect((await rename('owner', 'a'.repeat(80))).ok).toBe(true)
  })

  it('refuses the name of another brand its maker has, and keeps its own in any case', async () => {
    sql(`INSERT INTO brand (id, owner_user_id, name) VALUES ('b3', 'owner', 'Second')`)
    expect(await rename('admin', 'SECOND')).toEqual({ ok: false, error: 'name_taken' })
    expect(nameOf()).toBe('Studio')
    expect((await rename('admin', 'Studio')).ok).toBe(true)
    expect((await rename('admin', 'STUDIO')).ok).toBe(true)
    expect(nameOf()).toBe('STUDIO')
  })

  it('refuses someone who is demoted while they rename', async () => {
    const { db } = harness.current
    const update = db.update.bind(db)
    vi.spyOn(db, 'update').mockImplementationOnce((table) => {
      sql(`UPDATE brand_member SET role = 'member' WHERE user_id = 'admin'`)
      return update(table)
    })
    expect(await rename('admin', 'Too late')).toEqual({ ok: false, error: 'forbidden' })
    expect(nameOf()).toBe('Studio')
  })

  it('does not let onboarding rename for a creator who is now a member', async () => {
    await changeMemberRole(as('owner2'), { brandId: 'b1', userId: 'owner', role: 'member' })
    expect(await saveBrand(as('owner'), { name: 'Still mine' })).toEqual({ ok: false, error: 'forbidden' })
    expect(nameOf()).toBe('Studio')
  })
})

describe('a team always has an owner', () => {
  it('transfers to someone else, and refuses the last owner', async () => {
    await removeMember(as('owner'), { brandId: 'b1', userId: 'owner2' })
    expect(await changeMemberRole(as('owner'), { brandId: 'b1', userId: 'owner', role: 'member' })).toEqual({ ok: false, error: 'last_owner' })
    expect(await removeMember(as('owner'), { brandId: 'b1', userId: 'owner' })).toEqual({ ok: false, error: 'last_owner' })
    expect((await changeMemberRole(as('owner'), { brandId: 'b1', userId: 'member', role: 'owner' })).ok).toBe(true)
    expect((await removeMember(as('owner'), { brandId: 'b1', userId: 'owner' })).ok).toBe(true)
    expect([roleOf('owner'), roleOf('member')]).toEqual([undefined, 'owner'])
  })

  it('transfers in one step, or not at all', async () => {
    const give = (by: string, userId: string) => transferBrand(as(by), { brandId: 'b1', userId, yourRole: 'member' })
    expect(await give('admin', 'member')).toEqual({ ok: false, error: 'forbidden' })
    expect(await give('owner', 'owner')).toEqual({ ok: false, error: 'same_user' })
    expect(await give('owner', 'eve')).toEqual({ ok: false, error: 'member_not_found' })
    // A failed second write takes the first one with it.
    sql(`CREATE TRIGGER fails BEFORE UPDATE ON brand_member WHEN OLD.user_id = 'owner' BEGIN SELECT RAISE(ABORT, 'broken'); END`)
    await expect(give('owner', 'member')).rejects.toThrow()
    expect([roleOf('owner'), roleOf('member')]).toEqual(['owner', 'member'])
    sql(`DROP TRIGGER fails`)
    expect(await give('owner', 'member')).toEqual({ ok: true, userId: 'member', yourRole: 'member' })
    expect([roleOf('owner'), roleOf('member'), roleOf('owner2')]).toEqual(['member', 'owner', 'owner'])
  })

  it('keeps one when both owners step down at once', async () => {
    const results = await Promise.all(['owner', 'owner2'].map((id) => changeMemberRole(as(id), { brandId: 'b1', userId: id, role: 'member' })))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok && r.error === 'last_owner')).toHaveLength(1)
  })

  it('gives nothing back to an owner who is demoted while they transfer', async () => {
    const { db } = harness.current
    const write = db.batch.bind(db)
    vi.spyOn(db, 'batch').mockImplementationOnce(async (queries) => {
      await changeMemberRole(as('owner2'), { brandId: 'b1', userId: 'owner', role: 'member' })
      return write(queries)
    })
    expect(await transferBrand(as('owner'), { brandId: 'b1', userId: 'owner2', yourRole: 'admin' })).toEqual({ ok: false, error: 'changed' })
    expect(roleOf('owner')).toBe('member')
  })

  it.each(['owner', 'admin'] as const)('lets one of two of role %s remove or demote the other when both try at once', async (role) => {
    const pair = [role, `${role}2`]
    const removed = await Promise.all(pair.map((id, i) => removeMember(as(id), { brandId: 'b1', userId: pair[1 - i] })))
    expect(removed.filter((r) => r.ok)).toHaveLength(1)
    expect(pair.filter((id) => roleOf(id))).toHaveLength(1)
    const [left] = pair.filter((id) => roleOf(id))
    sql(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', '${pair.find((id) => id !== left)}', '${role}')`)
    const demoted = await Promise.all(pair.map((id, i) => changeMemberRole(as(id), { brandId: 'b1', userId: pair[1 - i], role: 'member' })))
    expect(demoted.filter((r) => r.ok)).toHaveLength(1)
    expect(pair.map(roleOf).sort()).toEqual(['member', role].sort())
  })

  it.each([
    ['made it', 'owner', ''],
    ['is in it', 'member', ''],
    ['started its plan', 'zed', `INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, stripe_synced_at) VALUES ('sub_1', 'b1', 'zed', 'cus_1', 'active', 0)`],
    ['started a top-up', 'zed', `INSERT INTO wallet_topup (id, user_id, brand_id, amount_cents, status) VALUES ('t1', 'zed', 'b1', 500, 'open')`],
    [
      'made an image',
      'zed',
      `INSERT INTO image_generation (id, user_id, brand_id, prompt, settings, reference_asset_ids, asset_id, status, hold_micros, created_at) VALUES ('g1', 'zed', 'b1', 'a cat', '{}', '[]', 'as_1', 'generating', 5, 1)`,
    ],
    [
      'commented on a video',
      'zed',
      `INSERT INTO video (id, brand_id, slug, title) VALUES ('v1', 'b1', 'launch', 'Launch');
       INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, object_key, status) VALUES ('vd1', 'v1', 'b.mp4', 'video/mp4', 1, 'k/b', 'ready');
       INSERT INTO video_comment (id, draft_id, author_user_id, body) VALUES ('vc1', 'vd1', 'zed', 'Shorter')`,
    ],
  ])('does not delete the account of someone who %s while others use the team', (_, userId, rows) => {
    sql(rows)
    expect(() => sql(`DELETE FROM user WHERE id = '${userId}'`)).toThrow('shared_brand')
  })

  it('knows every table whose rows are deleted with their user', () => {
    // A new one that holds a brand's data belongs in the trigger user_delete_spares_shared_brands. The others are the person's own.
    const own = ['account', 'agent_call_free_weekly_alert', 'agent_call_free_weekly_usage', 'billing_customer', 'mcp_oauth_code', 'mcp_oauth_grant', 'oauth_state', 'onboarding_progress', 'profile', 'session', 'video_access_request', 'video_invite_email', 'video_reply_email', 'video_reply_email_stop']
    const inTrigger = ['agent_call_subscription', 'brand', 'brand_member', 'image_generation', 'video_comment', 'wallet_topup']
    const tables = harness.current.sqlite
      .prepare(`SELECT DISTINCT m.name FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f."table" = 'user' AND f.on_delete = 'CASCADE'`)
      .all() as { name: string }[]
    expect(tables.map((t) => t.name).sort()).toEqual([...own, ...inTrigger].sort())
  })

  it('deletes an account with the teams that nobody else is in', () => {
    sql(`DELETE FROM user WHERE id = 'eve'; DELETE FROM user WHERE id = 'zed'`)
    expect(harness.current.sqlite.prepare('SELECT id FROM brand').all()).toEqual([{ id: 'b1' }])
    sql(`DELETE FROM brand WHERE id = 'b1'`)
    expect(harness.current.sqlite.prepare('SELECT * FROM brand_member').all()).toEqual([])
  })
})

describe('invites', () => {
  it('lets the invited email join, once, with no onboarding', async () => {
    const { inviteId, token } = await invite('Zed@X.co', 'admin')
    expect(harness.current.sqlite.prepare('SELECT token_hash FROM brand_invite').get()).not.toEqual({ token_hash: token })
    expect(await previewInvite(null, { token })).toEqual({ ok: true, invite: { inviteId, state: 'pending', brandName: 'Studio', role: 'admin', email: 'zed@x.co', invitedBy: 'owner' }, viewer: null })
    expect((await listMyInvites(as('zed'))).invites).toMatchObject([{ inviteId, brandId: 'b1', role: 'admin' }])
    const joined = { ok: true, brandId: 'b1', brandName: 'Studio', role: 'admin' }
    expect(await acceptInvite(as('zed'), { inviteId, displayName: 'Zed Zed' })).toEqual(joined)
    expect(await acceptInvite(as('zed'), { inviteId })).toEqual(joined)
    expect(harness.current.sqlite.prepare(`SELECT display_name, use_case, product_updates, onboarding_completed_at IS NOT NULL AS done FROM profile WHERE user_id = 'zed'`).get()).toEqual({ display_name: 'Zed Zed', use_case: 'invited', product_updates: 0, done: 1 })
    expect((await listMyInvites(as('zed'))).invites).toEqual([])
    await removeMember(as('owner'), { brandId: 'b1', userId: 'zed' })
    expect(await acceptInvite(as('zed'), { inviteId })).toEqual({ ok: false, error: 'used' })
    expect(roleOf('zed')).toBeUndefined()
  })

  it('adds a second team to an account that has one, and keeps its first and its profile', async () => {
    sql(`INSERT INTO profile (user_id, display_name, use_case, product_updates, onboarding_completed_at) VALUES ('eve', 'Eve', 'creator', 0, 5)`)
    const { inviteId } = await invite('eve@x.co')
    await acceptInvite(as('eve'), { inviteId, displayName: 'Other' })
    expect((await listBrands(as('eve'))).brands.map(({ id, role, active }) => [id, role, active])).toEqual([['b2', 'owner', true], ['b1', 'member', false]])
    expect(harness.current.sqlite.prepare(`SELECT display_name, use_case, onboarding_completed_at AS at FROM profile WHERE user_id = 'eve'`).get()).toEqual({ display_name: 'Eve', use_case: 'creator', at: 5 })
    // Onboarding's brand step renames the team she made, never the one she joined.
    await saveBrand(as('eve'), { name: 'Eve Two' })
    expect((await listBrands(as('eve'))).brands.map((b) => b.name)).toEqual(['Eve Two', 'Studio'])
  })

  it('refuses another account and an unverified email, and hides the address from them', async () => {
    const { inviteId, token } = await invite('zed@x.co')
    expect(await acceptInvite(as('eve'), { inviteId })).toEqual({ ok: false, error: 'not_found' })
    expect(await previewInvite(as('eve'), { token })).toMatchObject({ invite: { email: 'z•••@x.co' }, viewer: { email: 'eve@x.co', invited: false } })
    sql(`UPDATE user SET email_verified = 0 WHERE id = 'zed'`)
    expect(await acceptInvite(as('zed'), { inviteId })).toEqual({ ok: false, error: 'not_found' })
    expect((await listMyInvites(as('zed'))).invites).toEqual([])
    expect(await previewInvite(null, { token: 'nope' })).toEqual({ ok: false, error: 'not_found' })
  })

  it('stops working after 7 days, until it is sent again', async () => {
    const { inviteId, token } = await invite('zed@x.co')
    vi.useFakeTimers({ now: Date.now() + 7 * DAY + 1000, toFake: ['Date'] })
    try {
      expect(await previewInvite(null, { token })).toMatchObject({ invite: { state: 'expired' } })
      expect(await acceptInvite(as('zed'), { inviteId })).toEqual({ ok: false, error: 'expired' })
      expect(roleOf('zed')).toBeUndefined()
      expect(await listInvites(as('owner'), { brandId: 'b1' })).toMatchObject({ invites: [{ inviteId, expired: true }] })
      expect((await resendInvite(as('admin'), { inviteId })).ok).toBe(true)
      expect(await previewInvite(null, { token })).toEqual({ ok: false, error: 'not_found' })
      expect(await previewInvite(null, { token: lastToken() })).toMatchObject({ invite: { state: 'pending' } })
      expect((await acceptInvite(as('zed'), { inviteId })).ok).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('stops working when it is revoked or declined', async () => {
    const first = await invite('zed@x.co')
    expect((await revokeInvite(as('owner'), first)).ok).toBe(true)
    expect((await revokeInvite(as('owner'), first)).ok).toBe(true)
    expect(await acceptInvite(as('zed'), first)).toEqual({ ok: false, error: 'revoked' })
    const second = await invite('zed@x.co')
    expect((await declineInvite(as('zed'), second)).ok).toBe(true)
    expect(await acceptInvite(as('zed'), second)).toEqual({ ok: false, error: 'declined' })
    expect(await resendInvite(as('owner'), second)).toEqual({ ok: false, error: 'not_pending' })
    expect(roleOf('zed')).toBeUndefined()
  })

  it('keeps one open invite per address, and does not let an admin change an owner’s', async () => {
    const { inviteId, token } = await invite('zed@x.co', 'owner')
    expect(await inviteMembers(as('admin'), { brandId: 'b1', emails: ['zed@x.co'], role: 'member' })).toMatchObject({ ok: true, results: [{ ok: false, error: 'forbidden' }] })
    expect(await previewInvite(null, { token })).toMatchObject({ invite: { inviteId, role: 'owner' } })
    expect((await invite('zed@x.co', 'member')).inviteId).toBe(inviteId)
    expect(await previewInvite(null, { token: lastToken() })).toMatchObject({ invite: { inviteId, role: 'member' } })
  })

  /** Runs `change` between an operation's checks and its write, where it asks to send an email. */
  const meanwhile = (change: () => Promise<unknown>) => {
    let done = false
    Object.assign(env, {
      AUTH_LIMITER: {
        limit: async () => {
          if (!done) {
            done = true
            await change()
          }
          return { success: true }
        },
      },
    })
  }

  it('does not send an admin’s resend for an invite that became an owner’s', async () => {
    const { inviteId } = await invite('zed@x.co')
    meanwhile(() => invite('zed@x.co', 'owner'))
    expect(await resendInvite(as('admin'), { inviteId })).toEqual({ ok: false, error: 'not_pending' })
    expect(await previewInvite(null, { token: lastToken() })).toMatchObject({ invite: { inviteId, role: 'owner', state: 'pending' } })
    expect(mail).toHaveLength(2)
  })

  it('makes no second invite for someone who joins while they are invited again', async () => {
    const { inviteId } = await invite('zed@x.co')
    meanwhile(() => acceptInvite(as('zed'), { inviteId }))
    expect(await inviteMembers(as('owner'), { brandId: 'b1', emails: ['zed@x.co'] })).toMatchObject({ results: [{ ok: false, error: 'already_member' }] })
    await removeMember(as('owner'), { brandId: 'b1', userId: 'zed' })
    expect((await listMyInvites(as('zed'))).invites).toEqual([])
  })

  it('neither sends nor resends for an owner who is demoted in the meantime', async () => {
    const { inviteId, token } = await invite('zed@x.co', 'owner')
    const demote = () => changeMemberRole(as('owner2'), { brandId: 'b1', userId: 'owner', role: 'member' })
    meanwhile(demote)
    expect(await resendInvite(as('owner'), { inviteId })).toEqual({ ok: false, error: 'not_pending' })
    sql(`UPDATE brand_member SET role = 'owner' WHERE user_id = 'owner'`)
    meanwhile(demote)
    expect(await inviteMembers(as('owner'), { brandId: 'b1', emails: ['new@x.co'], role: 'owner' })).toMatchObject({ results: [{ ok: false, error: 'forbidden' }] })
    expect(await previewInvite(null, { token })).toMatchObject({ invite: { inviteId, state: 'pending' } })
    expect(mail).toHaveLength(1)
  })

  it('answers for each address', async () => {
    expect(await inviteMembers(as('owner'), { brandId: 'b1', emails: ['MEMBER@x.co', 'a@x.co', 'a@x.co'] })).toMatchObject({ results: [{ email: 'member@x.co', error: 'already_member' }, { email: 'a@x.co', ok: true }] })
    mailWorks = false
    expect(await inviteMembers(as('owner'), { brandId: 'b1', emails: ['b@x.co'] })).toMatchObject({ results: [{ ok: false, error: 'send_failed', inviteId: expect.any(String) }] })
    mayMail = false
    expect(await inviteMembers(as('owner'), { brandId: 'b1', emails: ['c@x.co'] })).toMatchObject({ results: [{ ok: false, error: 'rate_limited' }] })
    expect(await listInvites(as('owner'), { brandId: 'b1' })).toMatchObject({ invites: expect.arrayContaining([expect.objectContaining({ email: 'b@x.co' })]) })
    await expect(inviteMembers(as('owner'), { brandId: 'b1', emails: ['nope'] })).rejects.toThrow()
  })
})

describe('over MCP', () => {
  const agent = (userId: string, activeBrandId: string | null = null) => ({ userId, via: 'mcp' as const, runId: 'g1', grantId: 'g1', activeBrandId })

  it('works in the brand the agent picked, and falls back when the user leaves it', async () => {
    sql(`INSERT INTO brand_member (brand_id, user_id, role, created_at) VALUES ('b1', 'eve', 'member', 9)`)
    expect(await getBrandKit(agent('eve'))).toMatchObject({ brandId: 'b2' })
    expect(await getBrandKit(agent('eve', 'b1'))).toMatchObject({ brandId: 'b1' })
    await removeMember(as('eve'), { brandId: 'b1', userId: 'eve' })
    expect(await getBrandKit(agent('eve', 'b1'))).toMatchObject({ brandId: 'b2' })
    expect(await setActiveBrand(agent('eve'), { brandId: 'b1' })).toMatchObject({ ok: false, error: 'not_found' })
  })

  it('refuses a metered call of someone who leaves the brand in the middle of it, and changes no other brand', async () => {
    sql(`INSERT INTO brand_member (brand_id, user_id, role, created_at) VALUES ('b1', 'eve', 'member', 9)`)
    Object.assign(env, { BILLING_ENABLED: 'true' })
    // The call is counted after its brand is picked and before the tool runs.
    sql(`CREATE TRIGGER leaves AFTER INSERT ON agent_call_free_weekly_usage BEGIN DELETE FROM brand_member WHERE brand_id = 'b1' AND user_id = 'eve'; END`)
    const colors = () => harness.current.sqlite.prepare('SELECT colors FROM brand ORDER BY id').all()
    const before = colors()
    const answer = await executeMcpTool(agent('eve', 'b1'), 'update_brand_kit', { colors: ['#111111'] })
    Object.assign(env, { BILLING_ENABLED: 'false' })
    expect(roleOf('eve')).toBeUndefined()
    expect(answer).toMatchObject({ isError: true, result: { error: 'not_found' } })
    expect(colors()).toEqual(before)
  })

  it('renames the active brand, with the same rules', async () => {
    expect(await executeMcpTool(agent('member'), 'rename_brand', { name: 'Mine' })).toMatchObject({ isError: true, result: { error: 'forbidden' } })
    expect(await executeMcpTool(agent('eve'), 'rename_brand', { brandId: 'b1', name: 'Mine' })).toMatchObject({ isError: true, result: { error: 'not_found' } })
    expect(await executeMcpTool(agent('admin'), 'rename_brand', { name: '  ' })).toMatchObject({ isError: true, result: { error: 'invalid_input' } })
    expect(await executeMcpTool(agent('admin'), 'rename_brand', { name: 'New name' })).toMatchObject({ isError: false, result: { brandId: 'b1', name: 'New name' } })
    expect(await executeMcpTool(agent('member'), 'list_brands', {})).toMatchObject({ result: { brands: [{ id: 'b1', name: 'New name' }] } })
  })

  it('runs the team tools with the same rules, and says what to do', async () => {
    expect(await executeMcpTool(agent('member'), 'invite_member', { emails: ['a@x.co'] })).toMatchObject({ isError: true, result: { error: 'forbidden', message: expect.stringMatching(/owners and admins/i) } })
    expect(await executeMcpTool(agent('admin'), 'invite_member', { emails: ['zed@x.co'] })).toMatchObject({ isError: false, result: { results: [{ ok: true }] } })
    const mine = (await executeMcpTool(agent('zed'), 'list_my_invites', {})) as unknown as { result: { invites: { inviteId: string }[] } }
    expect(await executeMcpTool(agent('zed'), 'accept_invite', { inviteId: mine.result.invites[0].inviteId })).toMatchObject({ isError: false, result: { brandId: 'b1' } })
  })
})

it('moves brands, wallets and customers of the version before teams', () => {
  const { db, pending } = migratedDb({ before: '0100' })
  db.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'One', '1@x.co'), ('u2', 'Two', '2@x.co');
    INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('a', 'u1', 'A', 1), ('b', 'u2', 'B', 2), ('c', 'u2', 'C', 3);
    INSERT INTO billing_customer (user_id, stripe_customer_id) VALUES ('u1', 'cus_1'), ('u2', 'cus_2');
    INSERT INTO wallet_ledger (reference_id, entry_type, user_id, amount_micros, created_at) VALUES ('t1', 'topup', 'u1', 5, 1), ('t2', 'topup', 'u2', 7, 1);
  `)
  applyMigrations(db, pending)
  expect(db.prepare('SELECT brand_id, user_id, role FROM brand_member ORDER BY brand_id').all()).toEqual([
    { brand_id: 'a', user_id: 'u1', role: 'owner' },
    { brand_id: 'b', user_id: 'u2', role: 'owner' },
    { brand_id: 'c', user_id: 'u2', role: 'owner' },
  ])
  expect(db.prepare('SELECT brand_id, amount_micros FROM wallet_ledger ORDER BY brand_id').all()).toEqual([
    { brand_id: 'a', amount_micros: 5 },
    { brand_id: 'b', amount_micros: 7 },
  ])
  // What the live version still writes while this deploys.
  db.exec(`
    INSERT INTO user (id, name, email) VALUES ('u3', 'Three', '3@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('d', 'u3', 'D');
    INSERT INTO billing_customer (user_id, stripe_customer_id) VALUES ('u3', 'cus_3');
    INSERT INTO wallet_topup (id, user_id, amount_cents, status) VALUES ('t3', 'u3', 500, 'open');
    INSERT INTO wallet_ledger (reference_id, entry_type, user_id, brand_id, amount_micros, created_at) VALUES ('g1', 'image_hold', 'u2', 'c', -3, 4);
    INSERT INTO wallet_ledger (reference_id, entry_type, user_id, amount_micros, created_at) VALUES ('g1', 'image_settle', 'u2', 1, 5), ('t4', 'topup', 'u2', 9, 6);
  `)
  // A refund goes back to the wallet that was charged, and other money to the first brand.
  expect(db.prepare('SELECT entry_type, brand_id FROM wallet_ledger WHERE created_at > 4 ORDER BY created_at').all()).toEqual([{ entry_type: 'image_settle', brand_id: 'c' }, { entry_type: 'topup', brand_id: 'b' }])
  expect(db.prepare('SELECT brand_id FROM wallet_topup').all()).toEqual([{ brand_id: 'd' }])
  // Two's customer holds the cards and invoices of two brands, so neither takes it.
  expect(db.prepare('SELECT brand_id, stripe_customer_id FROM brand_billing_customer').all()).toEqual([{ brand_id: 'a', stripe_customer_id: 'cus_1' }, { brand_id: 'd', stripe_customer_id: 'cus_3' }])
})
