import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { text } from 'node:stream/consumers'
import { env } from 'cloudflare:workers'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { startFakeMeta, type FakeSend } from '../../../scripts/fake-meta'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle>, started: [] as string[] }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { receiveInstagramWebhook, verifyInstagramWebhook } = await import('./webhook-route')
const { pickPublicReply, recordPrivateReply, recordPublicReply, sendPrivateReply, sendPublicReply } = await import('./send')
/** What the Workflow does: the send, then recording what it came to. */
const send = async (eventId: string) => recordPublicReply(eventId, await sendPublicReply(eventId))
const { storeTokens } = await import('#/server/social/tokens')

// The app side: hands the fake's signed deliveries to the route.
const app = createServer(async (req, res) => {
  const response = await receiveInstagramWebhook(
    new Request(`http://app${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body: await text(req) }),
  )
  res.writeHead(response.status).end(await response.text())
})
await new Promise<void>((resolve) => app.listen(0, resolve))
const appOrigin = `http://localhost:${(app.address() as AddressInfo).port}`
const SECRET = 'app-secret'
const meta = await startFakeMeta(0, { appOrigin, appSecret: SECRET })
const origin = `http://localhost:${(meta.address() as AddressInfo).port}`
afterAll(() => {
  app.close()
  meta.close()
})

const STUDIO = '17841400123456789'
const MEDIA = '17841400123456789000'
const FAN = '17841499999999991'
const REPLIES = 'instagram_basic instagram_manage_insights instagram_manage_comments instagram_manage_messages'
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const control = async (path: string, params: Record<string, string>) =>
  (await fetch(new URL(`${path}?${new URLSearchParams(params)}`, origin), { method: 'POST' })).json()
const comment = (text: string, params: Record<string, string> = {}) =>
  control('/__fake/instagram/comment', { account: STUDIO, media: MEDIA, from: FAN, username: 'maya_k', text, ...params }) as Promise<{
    commentId: string
    status: number
  }>
const sends = async () => ((await (await fetch(new URL('/__fake/instagram/sends', origin))).json()) as FakeSend[]).filter((s) => s.accountId === STUDIO)

/** A token the fake knows, granted `permissions`, for @dana.studio. */
async function fakeToken(permissions: string[]) {
  const decide = new URL('/__fake/decide', origin)
  decide.search = new URLSearchParams({ redirect_uri: 'http://localhost/cb', state: 's', instagram: 'studio', continue: '1' }).toString()
  for (const p of permissions) decide.searchParams.append('permission', p)
  const code = new URL((await fetch(decide, { redirect: 'manual' })).headers.get('location')!).searchParams.get('code')!
  const token = await fetch(new URL(`/v27.0/oauth/access_token?${new URLSearchParams({ client_id: 'app', client_secret: SECRET, redirect_uri: 'http://localhost/cb', code })}`, origin))
  return ((await token.json()) as { access_token: string }).access_token
}

beforeEach(async () => {
  harness.started.length = 0
  Object.assign(env, {
    COMMENT_AUTO_REPLY_ENABLED: 'true',
    META_APP_SECRET: SECRET,
    META_GRAPH_ORIGIN: origin,
    META_WEBHOOK_VERIFY_TOKEN: 'verify-me',
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 6).toString('base64'),
    REPLY: {
      create: async ({ id }: { id: string }) => {
        harness.started.push(id)
      },
    },
  })
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'instagram', '${STUDIO}', 'dana.studio');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c1', 'b1', 'a1', 'instagram', 'active', '${REPLIES}', 'u1', 0);
    INSERT INTO reply_rule (id, brand_id, connection_id, target, media_id, trigger, keywords, public_replies, status, created_by_user_id)
      VALUES ('r1', 'b1', 'c1', 'all_posts', NULL, 'keywords', '["link"]', '["Sent!","On its way!"]', 'active', 'u1');
  `)
  await storeTokens('c1' as never, { accessToken: await fakeToken(REPLIES.split(' ')), accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null })
})

const events = () => rows(`SELECT comment_id AS comment, commenter_username AS who, comment_text AS text, reply_state AS state FROM reply_event ORDER BY created_at`)

describe('the webhook', () => {
  it("answers Meta's verification only with our verify token", async () => {
    const get = (token: string) =>
      verifyInstagramWebhook(new Request(`http://app/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=4242`))
    const ok = await get('verify-me')
    expect([ok.status, await ok.text()]).toEqual([200, '4242'])
    expect((await get('wrong')).status).toBe(403)
  })

  it('refuses an unsigned, a badly signed or an oversized delivery, and ignores everything while the flag is off', async () => {
    const body = JSON.stringify({ object: 'instagram', entry: [] })
    const post = (headers: Record<string, string>, payload = body) =>
      receiveInstagramWebhook(new Request('http://app/api/webhooks/instagram', { method: 'POST', headers, body: payload }))
    const sign = (payload: string, secret = SECRET) => 'sha256=' + createHmac('sha256', secret).update(payload).digest('hex')
    expect((await post({})).status).toBe(401)
    expect((await post({ 'x-hub-signature-256': sign(body, 'other-secret') })).status).toBe(401)
    expect((await post({ 'x-hub-signature-256': sign(body) })).status).toBe(200)
    const big = JSON.stringify({ object: 'instagram', entry: [], pad: 'x'.repeat(1024 * 1024) })
    expect((await post({ 'x-hub-signature-256': sign(big) }, big)).status).toBe(413)
    expect((await post({ 'x-hub-signature-256': sign('{') }, '{')).status).toBe(400)
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect((await post({})).status).toBe(200)
  })

  it('records a matching comment once and starts its send, and stores nothing for one that matches no rule', async () => {
    const first = await comment('Link please!')
    expect(first.status).toBe(200)
    await comment('just saying hi', { from: '17841499999999992' })
    expect(events()).toEqual([{ comment: first.commentId, who: 'maya_k', text: 'Link please!', state: 'none' }])
    expect(harness.started).toHaveLength(1)
    // Meta delivers again: nothing new.
    expect(await control('/__fake/instagram/redeliver', { comment: first.commentId })).toEqual({ status: 200 })
    // The same person again on the same post: one answer per person per post.
    await comment('link again')
    expect(events()).toHaveLength(1)
    expect(harness.started).toHaveLength(1)
  })

  it('accepts null where Meta may send it', async () => {
    const body = JSON.stringify({
      object: 'instagram',
      entry: [{ id: STUDIO, changes: [{ field: 'comments', value: { id: '18000000000000777', text: 'link', parent_id: null, from: { id: FAN, username: null }, media: { id: MEDIA } } }] }],
    })
    const response = await receiveInstagramWebhook(
      new Request('http://app/api/webhooks/instagram', {
        method: 'POST',
        headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', SECRET).update(body).digest('hex') },
        body,
      }),
    )
    expect(await response.json()).toEqual({ received: 1 })
  })

  it('refuses a body over 1 MiB even when content-length says it is small', async () => {
    const big = JSON.stringify({ object: 'instagram', entry: [], pad: 'x'.repeat(1024 * 1024) })
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(big))
        c.close()
      },
    })
    const response = await receiveInstagramWebhook(
      new Request('http://app/api/webhooks/instagram', {
        method: 'POST',
        headers: { 'content-length': '10', 'x-hub-signature-256': 'sha256=' + createHmac('sha256', SECRET).update(big).digest('hex') },
        body: stream,
        duplex: 'half',
      } as RequestInit),
    )
    expect(response.status).toBe(413)
  })

  it('answers through the oldest connection that can, when two brands connect the account', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u1', 'Side');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at, created_at)
        VALUES ('c2', 'b2', 'a1', 'instagram', 'active', '${REPLIES}', 'u1', 0, 9999999999999);
      INSERT INTO reply_rule (id, brand_id, connection_id, target, media_id, trigger, keywords, public_replies, status, created_by_user_id)
        VALUES ('r2', 'b2', 'c2', 'all_posts', NULL, 'any_comment', '[]', '["Hi"]', 'active', 'u1');
    `)
    await comment('link please')
    expect(rows(`SELECT brand_id AS brand, rule_id AS rule FROM reply_event`)).toEqual([{ brand: 'b1', rule: 'r1' }])
  })

  it("never answers the account's own comments or any reply", async () => {
    await comment('link', { from: STUDIO })
    await comment('link', { parent: '18000000000000999', from: '17841499999999993' })
    expect(events()).toEqual([])
  })

  it('ignores comments on an account that lost access, or whose rule is paused', async () => {
    harness.current.sqlite.exec(`UPDATE reply_rule SET status = 'paused'`)
    await comment('link')
    harness.current.sqlite.exec(`UPDATE reply_rule SET status = 'active'; UPDATE social_connection SET scopes = 'instagram_basic instagram_manage_comments'`)
    await comment('link', { from: '17841499999999994' })
    expect(events()).toEqual([])
  })
})

describe('the public reply', () => {
  const eventId = () => (rows(`SELECT id FROM reply_event`) as { id: string }[])[0].id

  it('picks the same reply for a comment every time', async () => {
    const replies = ['a', 'b', 'c']
    expect(await pickPublicReply('18000000000000001', replies)).toBe(await pickPublicReply('18000000000000001', replies))
  })

  it("posts one reply under the comment, records its id, and never answers that reply's own webhook", async () => {
    const { commentId } = await comment('link please')
    await send(eventId())
    await send(eventId())
    const sent = await sends()
    expect(sent.filter((s) => s.commentId === commentId)).toHaveLength(1)
    expect(['Sent!', 'On its way!']).toContain(sent.at(-1)!.message)
    expect(rows(`SELECT reply_state AS state, reply_comment_id AS reply FROM reply_event`)).toEqual([{ state: 'sent', reply: sent.at(-1)!.id }])
    // The fake delivers the reply's own webhook: from the account, under the comment. Nothing more is recorded.
    await new Promise((r) => setTimeout(r, 150))
    expect(events()).toHaveLength(1)
  })

  it('ends failed when Instagram refuses, uncertain when its answer is lost, and stops when the rule was paused', async () => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'public', failure: 'failed' })
    await send(eventId())
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'failed', code: 'failed' }])

    harness.current.sqlite.exec(`DELETE FROM reply_event`)
    await comment('link', { from: '17841499999999995' })
    await control('/__fake/instagram/fail', { send: 'public', failure: 'lost' })
    await send(eventId())
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'uncertain', code: 'uncertain' }])

    harness.current.sqlite.exec(`DELETE FROM reply_event`)
    await comment('link', { from: '17841499999999996' })
    harness.current.sqlite.exec(`UPDATE reply_rule SET status = 'paused'`)
    const before = (await sends()).length
    await send(eventId())
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'failed', code: 'access_ended' }])
    expect((await sends()).length).toBe(before)
  })

  it.each([
    ['the token is dead (190)', 'auth'],
    ['the permission is gone (10)', 'permission'],
  ])('marks the connection for reconnecting when Instagram says %s', async (_, failure) => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'public', failure })
    await send(eventId())
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'failed', code: 'reconnect' }])
    expect(rows(`SELECT status FROM social_connection`)).toEqual([{ status: 'needs_reauth' }])
  })

  it('leaves a connection the creator reconnected after the send alone, and its new token with it', async () => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'public', failure: 'auth' })
    const outcome = await sendPublicReply(eventId())
    await storeTokens('c1' as never, { accessToken: 'EAAnew', accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null }, new Date(Date.now() + 1000))
    await recordPublicReply(eventId(), outcome)
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'failed', code: 'reconnect' }])
    expect(rows(`SELECT status, (SELECT count(*) FROM connection_token) AS tokens FROM social_connection`)).toEqual([{ status: 'active', tokens: 1 }])
  })

  it('settles a row the recovery sweep called uncertain with the sure answer that arrives late', async () => {
    await comment('link')
    const outcome = await sendPublicReply(eventId())
    harness.current.sqlite.exec(`UPDATE reply_event SET reply_state = 'uncertain', failure_code = 'uncertain'`)
    await recordPublicReply(eventId(), outcome)
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'sent', code: null }])
  })

  it('records a rate-limit refusal without touching the connection', async () => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'public', failure: 'rate' })
    await send(eventId())
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'failed', code: 'rate_limited' }])
    expect(rows(`SELECT status FROM social_connection`)).toEqual([{ status: 'active' }])
  })

  it("keeps a reply that posted as sent when recording it first failed: the outcome is recorded again, not re-sent", async () => {
    await comment('link')
    const outcome = await sendPublicReply(eventId())
    expect(outcome.state).toBe('sent')
    expect(rows(`SELECT reply_state AS state FROM reply_event`)).toEqual([{ state: 'calling' }])
    await recordPublicReply(eventId(), outcome)
    await recordPublicReply(eventId(), outcome)
    expect(rows(`SELECT reply_state AS state FROM reply_event`)).toEqual([{ state: 'sent' }])
  })
})

describe('the private message', () => {
  const eventId = () => (rows(`SELECT id FROM reply_event`) as { id: string }[])[0].id
  /** Both sends, as the Workflow runs them. */
  const run = async (id: string) => {
    await recordPublicReply(id, await sendPublicReply(id))
    await recordPrivateReply(id, await sendPrivateReply(id))
  }
  const dm = () => rows(`SELECT reply_state AS reply, dm_state AS dm, dm_failure_code AS code FROM reply_event`)

  beforeEach(() => {
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_text = 'Here you go!', link_url = 'https://glendy.ai/recipe'`)
  })

  it('sends one text message after the reply, with the link on its own line, and keeps its thread id', async () => {
    const { commentId } = await comment('link please')
    await run(eventId())
    await run(eventId())
    const messages = (await sends()).filter((x) => x.kind === 'private' && x.commentId === commentId)
    expect(messages.map((m) => m.message)).toEqual(['Here you go!\nhttps://glendy.ai/recipe'])
    expect(rows(`SELECT dm_state AS dm, dm_message_id AS id, dm_recipient_id AS recipient, commenter_id AS commenter FROM reply_event`)).toEqual([
      { dm: 'sent', id: messages[0].id, recipient: messages[0].recipientId, commenter: FAN },
    ])
  })

  it('sends only the message for a rule without public replies', async () => {
    harness.current.sqlite.exec(`UPDATE reply_rule SET public_replies = '[]'`)
    const { commentId } = await comment('link please')
    await run(eventId())
    expect(dm()).toEqual([{ reply: 'skipped', dm: 'sent', code: null }])
    expect((await sends()).filter((x) => x.commentId === commentId).map((x) => x.kind)).toEqual(['private'])
  })

  it.each([
    ['window', 'window_closed'],
    ['window_messenger', 'window_closed'],
    ['already_replied', 'already_replied'],
    ['already_replied_messenger', 'already_replied'],
    ['messages_closed', 'messages_closed'],
  ])("records Instagram's %s refusal and leaves the connection alone", async (failure, code) => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'private', failure })
    await run(eventId())
    expect(dm()).toEqual([{ reply: 'sent', dm: 'failed', code }])
    expect(rows(`SELECT status FROM social_connection`)).toEqual([{ status: 'active' }])
  })

  it('follows the rule as it is at send time: a message removed meanwhile is not sent, one added later is not sent', async () => {
    await comment('link')
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_text = NULL, link_url = NULL`)
    await run(eventId())
    expect(dm()).toEqual([{ reply: 'sent', dm: 'failed', code: 'access_ended' }])
    harness.current.sqlite.exec(`DELETE FROM reply_event; UPDATE reply_rule SET dm_text = NULL`)
    const { commentId } = await comment('link', { from: '17841499999999998' })
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_text = 'Late'`)
    await run(eventId())
    expect(dm()).toEqual([{ reply: 'sent', dm: null, code: null }])
    expect((await sends()).filter((x) => x.commentId === commentId).map((x) => x.kind)).toEqual(['public'])
  })

  it('marks the connection for reconnecting when the message permission is gone, and is uncertain when the answer is lost', async () => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'private', failure: 'lost' })
    await run(eventId())
    expect(dm()).toEqual([{ reply: 'sent', dm: 'uncertain', code: 'uncertain' }])
    harness.current.sqlite.exec(`DELETE FROM reply_event`)
    await comment('link', { from: '17841499999999997' })
    await control('/__fake/instagram/fail', { send: 'private', failure: 'permission' })
    await run(eventId())
    expect(dm()).toEqual([{ reply: 'sent', dm: 'failed', code: 'reconnect' }])
    expect(rows(`SELECT status FROM social_connection`)).toEqual([{ status: 'needs_reauth' }])
  })
})
