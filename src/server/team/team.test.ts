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

const { changeMemberRole, listMembers, removeMember } = await import('./members')
const { acceptInvite, declineInvite, inviteMembers, listInvites, listMyInvites, previewInvite, resendInvite, revokeInvite } = await import('./invites')
const { getBrandKit, listBrands, saveBrand } = await import('#/server/brands')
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

describe('a team always has an owner', () => {
  it('transfers to someone else, and refuses the last owner', async () => {
    await removeMember(as('owner'), { brandId: 'b1', userId: 'owner2' })
    expect(await changeMemberRole(as('owner'), { brandId: 'b1', userId: 'owner', role: 'member' })).toEqual({ ok: false, error: 'last_owner' })
    expect(await removeMember(as('owner'), { brandId: 'b1', userId: 'owner' })).toEqual({ ok: false, error: 'last_owner' })
    expect((await changeMemberRole(as('owner'), { brandId: 'b1', userId: 'member', role: 'owner' })).ok).toBe(true)
    expect((await removeMember(as('owner'), { brandId: 'b1', userId: 'owner' })).ok).toBe(true)
    expect([roleOf('owner'), roleOf('member')]).toEqual([undefined, 'owner'])
  })

  it('keeps one when both owners step down at once', async () => {
    const results = await Promise.all(['owner', 'owner2'].map((id) => changeMemberRole(as(id), { brandId: 'b1', userId: id, role: 'member' })))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok && r.error === 'last_owner')).toHaveLength(1)
  })

  it('keeps a shared team when an owner’s account is deleted, and deletes a team nobody else is in', () => {
    sql(`DELETE FROM user WHERE id = 'owner'; DELETE FROM user WHERE id = 'eve'`)
    expect(harness.current.sqlite.prepare('SELECT id, owner_user_id FROM brand').all()).toEqual([{ id: 'b1', owner_user_id: 'owner2' }])
    sql(`DELETE FROM brand WHERE id = 'b1'`)
    expect(harness.current.sqlite.prepare('SELECT * FROM brand_member').all()).toEqual([])
  })

  it('does not delete the account of a last owner with a team', () => {
    sql(`DELETE FROM brand_member WHERE user_id = 'owner2'`)
    expect(() => sql(`DELETE FROM user WHERE id = 'owner'`)).toThrow('last_owner')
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
    expect(harness.current.sqlite.prepare(`SELECT display_name, use_case, onboarding_completed_at IS NOT NULL AS done FROM profile WHERE user_id = 'zed'`).get()).toEqual({ display_name: 'Zed Zed', use_case: 'invited', done: 1 })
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
  // Two's customer holds the cards and invoices of two brands, so neither takes it.
  expect(db.prepare('SELECT brand_id, stripe_customer_id FROM brand_billing_customer').all()).toEqual([{ brand_id: 'a', stripe_customer_id: 'cus_1' }])
})
