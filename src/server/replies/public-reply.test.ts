import { env } from 'cloudflare:workers'
import { beforeEach, expect, it, vi } from 'vitest'
import { SIGN_OFF } from '#/lib/replies'
import { migratedDrizzle } from '#/server/db/test-db'
import { PlatformError } from '#/server/social/types'

const h = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return h.current.db
  },
}))
vi.mock('#/server/log', async (original) => ({ ...(await original<object>()), log: () => undefined }))
vi.mock('#/server/social/tokens', async (original) => ({ ...(await original<object>()), connectionGrant: async () => ({ accessToken: 't', issuedAt: 1 }), markTokenDead: async (id: string) => (dead.push(id), []) }))
const dead: string[] = []

/** Meta's answer for a comment that is gone, and for a call it doesn't allow on one that isn't. */
const gone = new PlatformError('bad_response', { code: 100, subcode: 33, httpStatus: 400 })
let up: Map<string, string>
let refuse: { call: 'post' | 'delete' | 'read'; error: Error } | undefined
/** Whether the token can read the comment the reply answers. */
let reachable = true
function fail(call: 'post' | 'delete' | 'read') {
  if (refuse?.call !== call) return
  const { error } = refuse
  refuse = undefined
  throw error
}
vi.mock('#/server/social/meta', async (original) => ({
  ...(await original<object>()),
  metaCommentText: async (_: string, id: string) => {
    fail('read')
    if (id === 'cm1' ? !reachable : !up.has(id)) throw gone
    return up.get(id)
  },
  metaReplyToComment: async (_: string, to: string, text: string) => {
    fail('post')
    expect(to).toBe('cm1')
    const id = `new${up.size}`
    up.set(id, text)
    return id
  },
  metaDeleteComment: async (_: string, id: string) => {
    fail('delete')
    if (!up.delete(id)) throw gone
  },
}))

const { deletePublicReply, getPublicReply, writePublicReply } = await import('./public-reply')
const { deleteReplyRule } = await import('./rules')
const dana = { userId: 'u1' }
const e1 = { eventId: 'e1' }
const row = () => h.current.sqlite.prepare(`SELECT reply_state AS state, failure_code AS code, reply_comment_id AS reply FROM reply_event WHERE id = 'e1'`).get()
const set = (sql: string) => h.current.sqlite.exec(`UPDATE reply_event SET ${sql} WHERE id = 'e1'`)

beforeEach(() => {
  Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'true' })
  up = new Map([['old', `Thanks!${SIGN_OFF}`]])
  refuse = undefined
  reachable = true
  dead.length = 0
  h.current = migratedDrizzle()
  h.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'instagram', '1', 'dana.studio');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c1', 'b1', 'a1', 'instagram', 'active', 'instagram_basic instagram_manage_comments instagram_manage_messages', 'u1', 0);
    INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, status, created_by_user_id) VALUES ('r1', 'b1', 'c1', 'all_posts', 'any_comment', 'active', 'u1');
    INSERT INTO reply_event (id, brand_id, connection_id, rule_id, comment_id, media_id, commenter_id, comment_text, received_at, reply_state, reply_comment_id)
      VALUES ('e1', 'b1', 'c1', 'r1', 'cm1', 'm', 'p1', 'hi', ${Date.now()}, 'sent', 'old');
  `)
})

it('adds, edits and deletes the reply under a comment', async () => {
  expect(await getPublicReply(dana, e1)).toEqual({ ok: true, text: 'Thanks!' })
  expect(await writePublicReply(dana, { ...e1, text: 'Thank you!' })).toEqual({ ok: true })
  expect([...up.values()]).toEqual([`Thank you!${SIGN_OFF}`])
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: true })
  expect(up.size).toBe(0)
  expect(row()).toEqual({ state: 'skipped', code: 'deleted', reply: null })
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: false, error: 'no_reply' })
  expect(await writePublicReply(dana, { ...e1, text: 'Again' })).toEqual({ ok: true })
  expect(row()).toEqual({ state: 'sent', code: null, reply: [...up.keys()][0] })
})

it("is only for the event's owner, with an account that can answer comments", async () => {
  for (const act of [getPublicReply, deletePublicReply]) expect(await act({ userId: 'u2' }, e1)).toEqual({ ok: false, error: 'not_found' })
  expect(await writePublicReply({ userId: 'u2' }, { ...e1, text: 'x' })).toEqual({ ok: false, error: 'not_found' })
  h.current.sqlite.exec(`UPDATE social_connection SET scopes = 'instagram_basic'`)
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: false, error: 'replies_off' })
  expect(up.has('old')).toBe(true)
})

it('leaves a reply that is still going out to its send, and lets one of two changes at once through', async () => {
  for (const state of ['none', 'calling']) {
    set(`reply_state = '${state}'`)
    expect(await writePublicReply(dana, { ...e1, text: 'x' })).toEqual({ ok: false, error: 'busy' })
  }
  set(`reply_state = 'sent'`)
  const both = await Promise.all([writePublicReply(dana, { ...e1, text: 'one' }), writePublicReply(dana, { ...e1, text: 'two' })])
  expect(both.filter((r) => r.ok)).toHaveLength(1)
  expect(up.size).toBe(1)
})

it('keeps the old reply when Instagram refuses the change, and says when it is unclear or half done', async () => {
  refuse = { call: 'post', error: new PlatformError('bad_response', { code: 100, httpStatus: 400 }) }
  expect(await writePublicReply(dana, { ...e1, text: 'x' })).toEqual({ ok: false, error: 'failed' })
  refuse = { call: 'delete', error: new PlatformError('rate_limited', { code: 613, httpStatus: 400 }) }
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: false, error: 'rate_limited' })
  expect(row()).toEqual({ state: 'sent', code: null, reply: 'old' })

  refuse = { call: 'delete', error: new PlatformError('bad_response', { code: 100, httpStatus: 400 }) }
  expect(await writePublicReply(dana, { ...e1, text: 'new' })).toEqual({ ok: false, error: 'old_reply_left' })
  expect(row()).toEqual({ state: 'sent', code: null, reply: 'new1' })

  refuse = { call: 'delete', error: new PlatformError('transient', { httpStatus: 502 }) }
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: false, error: 'uncertain' })
  expect(row()).toEqual({ state: 'sent', code: null, reply: 'new1' })
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: true })
})

it('counts a reply deleted in the Instagram app as deleted, but not one Instagram only refuses to delete', async () => {
  refuse = { call: 'delete', error: gone }
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: false, error: 'failed' })
  expect(row()).toEqual({ state: 'sent', code: null, reply: 'old' })
  up.clear()
  reachable = false
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: false, error: 'failed' })
  reachable = true
  expect(await getPublicReply(dana, e1)).toEqual({ ok: false, error: 'no_reply' })
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: true })
  expect(row()).toEqual({ state: 'skipped', code: 'deleted', reply: null })
})

it("doesn't call a comment's reply deleted while an unconfirmed one may be up", async () => {
  refuse = { call: 'post', error: new PlatformError('transient', { httpStatus: 502 }) }
  expect(await writePublicReply(dana, { ...e1, text: 'new' })).toEqual({ ok: false, error: 'uncertain' })
  expect(row()).toEqual({ state: 'uncertain', code: 'uncertain', reply: 'old' })
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: false, error: 'uncertain' })
  expect(up.size).toBe(0)
  expect(row()).toEqual({ state: 'uncertain', code: 'uncertain', reply: null })
})

it('disconnects the account for a dead token, not for a read or a delete it may not make', async () => {
  const code10 = new PlatformError('scope_missing', { code: 10, httpStatus: 403 })
  refuse = { call: 'read', error: code10 }
  expect(await getPublicReply(dana, e1)).toEqual({ ok: false, error: 'unreadable' })
  refuse = { call: 'delete', error: code10 }
  expect(await deletePublicReply(dana, e1)).toEqual({ ok: false, error: 'failed' })
  expect(dead).toEqual([])
  refuse = { call: 'read', error: new PlatformError('auth_invalid', { code: 190, httpStatus: 401 }) }
  expect(await getPublicReply(dana, e1)).toEqual({ ok: false, error: 'reconnect' })
  expect(dead).toEqual(['c1'])
})

it("waits out Instagram's rate limit", async () => {
  h.current.sqlite.exec(`INSERT INTO reply_lane (key, retry_at) VALUES ('public:1', ${Date.now() + 60_000})`)
  expect(await writePublicReply(dana, { ...e1, text: 'x' })).toEqual({ ok: false, error: 'rate_limited' })
  expect([...up.keys()]).toEqual(['old'])
})

it('tries D1 again once the reply is posted, so its id is kept', async () => {
  h.current.sqlite.exec(`CREATE TRIGGER blip BEFORE UPDATE ON reply_event WHEN NEW.reply_state = 'sent' BEGIN SELECT RAISE(ABORT, 'down'); END`)
  const written = writePublicReply(dana, { ...e1, text: 'new' })
  await vi.waitFor(() => expect(up.size).toBe(2))
  h.current.sqlite.exec('DROP TRIGGER blip')
  expect(await written).toEqual({ ok: true })
  expect(row()).toEqual({ state: 'sent', code: null, reply: 'new1' })
})

it('keeps a comment answered after its reply and then its rule are deleted', async () => {
  await deletePublicReply(dana, e1)
  expect(await deleteReplyRule(dana, { ruleId: 'r1' })).toEqual({ ok: true })
  expect(h.current.sqlite.prepare('SELECT comment_id AS id FROM reply_answered').all()).toEqual([{ id: 'cm1' }])
})
