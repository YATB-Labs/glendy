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

const captured = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({ ...(await original<object>()), captureUserEvent: captured }))

const { receiveInstagramWebhook, verifyInstagramWebhook } = await import('./webhook-route')
const { parseInstagramDelivery } = await import('./webhook')
const { pickPublicReply, recordLinkMessage, recordPrivateReply, recordPublicReply, sendLinkMessage, sendPrivateReply, sendPublicReply } =
  await import('./send')
const { createReplyRule, deleteReplyRule } = await import('./rules')
const { signReplyPostback } = await import('./postback')
const { MAX_PROVIDER_RETRIES, providerRetryAt, takeReplySlot } = await import('./limits')
/** What the Workflow does: the send, then recording what it came to. */
const send = async (eventId: string) => recordPublicReply(eventId, await sendPublicReply(eventId))
const { storeTokens } = await import('#/server/social/tokens')
const { confirmRepliesSubscription } = await import('./subscription')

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
  captured.mockClear()
  await fetch(new URL('/__fake/instagram/publish', origin), { method: 'DELETE' })
  harness.started.length = 0
  Object.assign(env, {
    COMMENT_AUTO_REPLY_ENABLED: 'true',
    BILLING_ENABLED: 'false',
    META_APP_SECRET: SECRET,
    META_GRAPH_ORIGIN: origin,
    META_WEBHOOK_VERIFY_TOKEN: 'verify-me',
    BETTER_AUTH_SECRET: 'auth-secret',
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
    INSERT INTO reply_rule (id, brand_id, connection_id, target, media_id, trigger, keywords, public_replies, watermark, status, created_by_user_id)
      VALUES ('r1', 'b1', 'c1', 'all_posts', NULL, 'keywords', '["link"]', '["Sent!","On its way!"]', 0, 'active', 'u1');
  `)
  // Unsigned here, and honoured while billing is off; "the watermark" covers signing.
  await storeTokens('c1' as never, { accessToken: await fakeToken(REPLIES.split(' ')), accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null })
})

/** A delivery signed as Meta signs it. */
const signed = (body: unknown) => {
  const payload = JSON.stringify(body)
  const signature = 'sha256=' + createHmac('sha256', SECRET).update(payload).digest('hex')
  return new Request('http://app/api/webhooks/instagram', { method: 'POST', headers: { 'x-hub-signature-256': signature }, body: payload })
}

const replied = (status: 'sent' | 'failed') => ['u1', { event: 'auto_reply_sent', properties: { platform: 'instagram', status } }]
const REVOKED = ['u1', { event: 'social_account_disconnected', properties: { platform: 'instagram', reason: 'token_revoked' } }]
const events = () => rows(`SELECT comment_id AS comment, commenter_username AS who, comment_text AS text, reply_state AS state FROM reply_event ORDER BY created_at`)

describe('the webhook', () => {
  it("answers Meta's verification only with our verify token", async () => {
    const get = (token: string) =>
      verifyInstagramWebhook(new Request(`http://app/api/webhooks/instagram?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=4242`))
    const ok = await get('verify-me')
    expect([ok.status, await ok.text()]).toEqual([200, '4242'])
    expect((await get('wrong')).status).toBe(403)
  })

  it('refuses an unsigned, a badly signed or an oversized delivery, and while the flag is off still checks the signature, then ignores it', async () => {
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
    expect((await post({})).status).toBe(401)
    expect((await post({ 'x-hub-signature-256': sign(body, 'other-secret') })).status).toBe(401)
    const comment = JSON.stringify({
      object: 'instagram',
      entry: [{ id: STUDIO, changes: [{ field: 'comments', value: { id: '17900000000000099', text: 'link', from: { id: FAN }, media: { id: MEDIA } } }] }],
    })
    expect((await post({ 'x-hub-signature-256': sign(comment) }, comment)).status).toBe(200)
    expect(events()).toEqual([])
  })

  it('records a matching comment once and starts its send, and stores nothing for one that matches no rule', async () => {
    const first = await comment('Link please!')
    expect(first.status).toBe(200)
    await comment('just saying hi', { from: '17841499999999992' })
    expect(events()).toEqual([{ comment: first.commentId, who: 'maya_k', text: 'Link please!', state: 'none' }])
    expect(harness.started).toHaveLength(1)
    // Meta delivers again: nothing new.
    expect(await control('/__fake/instagram/redeliver', { comment: first.commentId })).toEqual({ status: 200 })
    // The same person again on the same post: each rule answers a person once per post.
    await comment('link again')
    expect(events()).toHaveLength(1)
    expect(harness.started).toHaveLength(1)
  })

  it('answers with the matching one of many all-posts rules, the longer keyword when two match, and each rule once per person', async () => {
    // r2 is newer than r1.
    harness.current.sqlite.exec(`
      INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, keywords, public_replies, status, created_by_user_id, created_at)
        VALUES ('r2', 'b1', 'c1', 'all_posts', 'keywords', '["recipe"]', '["Coming up!"]', 'active', 'u1', ${Date.now() + 1000});
    `)
    const link = await comment('link please', { from: '17841499999999992' })
    const recipe = await comment('recipe please', { from: '17841499999999993' })
    const both = await comment('recipe link please')
    await control('/__fake/instagram/redeliver', { comment: both.commentId })
    // The same person on the same post: the other rule's keyword is answered too, a repeat of either isn't.
    const second = await comment('link')
    await comment('recipe')
    await comment('link!')
    expect(rows(`SELECT comment_id AS comment, rule_id AS rule FROM reply_event ORDER BY rule_id, comment_id`)).toEqual(
      [
        { comment: link.commentId, rule: 'r1' },
        { comment: second.commentId, rule: 'r1' },
        { comment: both.commentId, rule: 'r2' },
        { comment: recipe.commentId, rule: 'r2' },
      ].sort((a, b) => a.rule.localeCompare(b.rule) || a.comment.localeCompare(b.comment)),
    )
    expect(harness.started).toHaveLength(4)
  })

  it("lets a keyword follow Any comment's answer to a person, never the other way round", async () => {
    harness.current.sqlite.exec(`
      INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, keywords, public_replies, status, created_by_user_id)
        VALUES ('any', 'b1', 'c1', 'all_posts', 'any_comment', '[]', '["Hi!"]', 'active', 'u1');
    `)
    const rules = (from: string) => rows(`SELECT rule_id AS rule FROM reply_event WHERE commenter_id = '${from}' ORDER BY rule_id`).map((r) => (r as { rule: string }).rule)
    await comment('so pretty', { from: '17841499999999992' })
    await comment('link please', { from: '17841499999999992' })
    expect(rules('17841499999999992')).toEqual(['any', 'r1'])
    await comment('link please', { from: '17841499999999993' })
    await comment('thanks!', { from: '17841499999999993' })
    expect(rules('17841499999999993')).toEqual(['r1'])
  })

  it('never answers again a comment whose rule was deleted, and keeps Any comment quiet for that person there', async () => {
    harness.current.sqlite.exec(`
      INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, keywords, public_replies, status, created_by_user_id)
        VALUES ('any', 'b1', 'c1', 'all_posts', 'any_comment', '[]', '["Hi!"]', 'active', 'u1'),
          ('guide', 'b1', 'c1', 'all_posts', 'keywords', '["guide"]', '["Guide!"]', 'active', 'u1');
    `)
    const answered = await comment('guide link')
    const queued = await comment('guide', { from: '17841499999999992' })
    await send((rows(`SELECT id FROM reply_event WHERE comment_id = '${answered.commentId}'`)[0] as { id: string }).id)
    expect(await deleteReplyRule({ userId: 'u1' }, { ruleId: 'guide' })).toEqual({ ok: true })
    // Its activity is gone; only the answered comment's ids stay.
    expect(events()).toEqual([])
    expect(rows(`SELECT comment_id AS comment FROM reply_answered`)).toEqual([{ comment: answered.commentId }])
    // Delivered again, it also matches r1; the person's next comment only matches Any comment.
    await control('/__fake/instagram/redeliver', { comment: answered.commentId })
    await comment('thanks!')
    expect(events()).toEqual([])
    // One nothing was sent for yet is still answered, and so is the person's new keyword.
    await control('/__fake/instagram/redeliver', { comment: queued.commentId })
    await comment('link please')
    expect(rows(`SELECT rule_id AS rule FROM reply_event ORDER BY rule_id`)).toEqual([{ rule: 'any' }, { rule: 'r1' }])
  })

  describe('a rule for the next post', () => {
    const create = (rule: Record<string, unknown>) =>
      createReplyRule({ userId: 'u1' }, { brandId: 'b1', connectionId: 'c1', rule: { target: 'next_post', trigger: 'keywords', keywords: ['guide'], publicReplies: ['Guide!'], ...rule } as never })
    const publish = async () => ((await control('/__fake/instagram/publish', { account: STUDIO })) as { mediaId: string }).mediaId
    const targets = () => rows(`SELECT target, media_id AS media, status FROM reply_rule WHERE id <> 'r1' ORDER BY created_at, id`)

    it('answers nothing until a post goes out, then becomes the rule for the first one, never a later one', async () => {
      expect((await create({})).ok).toBe(true)
      await comment('guide')
      expect([events(), targets()]).toEqual([[], [{ target: 'next_post', media: null, status: 'active' }]])
      const first = await publish()
      const later = await publish()
      harness.current.sqlite.exec(`UPDATE reply_rule SET created_at = created_at - 5000`)
      await control('/__fake/instagram/comment', { account: STUDIO, media: later, from: FAN, text: 'guide' })
      expect(events()).toEqual([])
      await control('/__fake/instagram/comment', { account: STUDIO, media: first, from: FAN, text: 'guide' })
      expect(events()).toHaveLength(1)
      expect(targets()).toEqual([{ target: 'post', media: first, status: 'active' }])
    })

    it.each(['2', '4', '429'])('takes the comment again when Instagram did not say which post is next (error %s)', async (code) => {
      await create({})
      const media = await publish()
      await control('/__fake/instagram/fail-media', { code })
      const missed = (await control('/__fake/instagram/comment', { account: STUDIO, media, from: FAN, text: 'guide' })) as { commentId: string; status: number }
      expect([missed.status, events()]).toEqual([500, []])
      expect(await control('/__fake/instagram/redeliver', { comment: missed.commentId })).toEqual({ status: 200 })
      expect(events()).toHaveLength(1)
    })

    it('keeps its keywords apart from other waiting rules only, frees them once its post is out, and needs View posts', async () => {
      expect((await create({})).ok).toBe(true)
      expect((await create({ target: 'all_posts' })).ok).toBe(true)
      expect(await create({})).toEqual({ ok: false, error: 'keyword_taken', keyword: 'guide' })
      expect((await create({ trigger: 'any_comment' })).ok).toBe(true)
      expect(await create({ trigger: 'any_comment' })).toEqual({ ok: false, error: 'next_post_taken' })
      const media = await publish()
      expect((await create({})).ok).toBe(true)
      expect(targets().map((r) => (r as { media: string | null }).media ?? '').sort()).toEqual(['', '', media, media])
      harness.current.sqlite.exec(`UPDATE social_connection SET scopes = 'instagram_basic instagram_manage_comments instagram_manage_messages'`)
      expect(await create({ keywords: ['menu'] })).toEqual({ ok: false, error: 'view_off' })
    })

    it("passes over a post whose own rules already answer, and takes the one after it", async () => {
      await create({ trigger: 'any_comment' })
      await create({})
      harness.current.sqlite.exec(`UPDATE reply_rule SET created_at = created_at - 5000`)
      const own = await publish()
      harness.current.sqlite.exec(`
        INSERT INTO reply_rule (id, brand_id, connection_id, target, media_id, trigger, keywords, public_replies, status, created_by_user_id)
          VALUES ('own-any', 'b1', 'c1', 'post', '${own}', 'any_comment', '[]', '["Mine"]', 'active', 'u1'),
            ('own-guide', 'b1', 'c1', 'post', '${own}', 'keywords', '["guide"]', '["Mine"]', 'active', 'u1');
      `)
      await control('/__fake/instagram/comment', { account: STUDIO, media: own, from: FAN, text: 'guide' })
      expect(rows(`SELECT rule_id AS rule FROM reply_event`)).toEqual([{ rule: 'own-guide' }])
      expect(rows(`SELECT count(*) AS n FROM reply_rule WHERE target = 'next_post' AND status = 'active'`)).toEqual([{ n: 2 }])
      await new Promise((r) => setTimeout(r, 1100))
      const after = await publish()
      await control('/__fake/instagram/comment', { account: STUDIO, media: after, from: FAN, text: 'guide' })
      expect(rows(`SELECT trigger FROM reply_rule WHERE target = 'post' AND media_id = '${after}' ORDER BY trigger`)).toEqual([{ trigger: 'any_comment' }, { trigger: 'keywords' }])
      expect(rows(`SELECT count(*) AS n FROM reply_event WHERE media_id = '${after}'`)).toEqual([{ n: 1 }])
    })

    it('finds its post behind more than a page of newer ones', async () => {
      await create({})
      harness.current.sqlite.exec(`UPDATE reply_rule SET created_at = created_at - 5000`)
      const first = await publish()
      for (let i = 0; i < 30; i++) await publish()
      await control('/__fake/instagram/comment', { account: STUDIO, media: first, from: FAN, text: 'guide' })
      expect(targets()).toEqual([{ target: 'post', media: first, status: 'active' }])
    })

    it('still queues the other comments of a delivery when Instagram did not answer for one', async () => {
      await create({})
      const media = await publish()
      const value = (id: string, text: string, from: string) => ({ field: 'comments', value: { id, text, from: { id: from }, media: { id: media } } })
      const body = { object: 'instagram', entry: [{ id: STUDIO, changes: [value('18000000000000801', 'guide', FAN), value('18000000000000802', 'link', '17841499999999992')] }] }
      await control('/__fake/instagram/fail-media', {})
      expect((await receiveInstagramWebhook(signed(body))).status).toBe(500)
      expect(events()).toMatchObject([{ comment: '18000000000000802' }])
      expect((await receiveInstagramWebhook(signed(body))).status).toBe(200)
      expect(events()).toHaveLength(2)
    })

    it('checks the keywords it has when it gets its post, not the ones it had before', async () => {
      const made = await create({})
      if (!made.ok) throw new Error(made.error)
      const media = await publish()
      harness.current.sqlite.exec(`
        INSERT INTO reply_rule (id, brand_id, connection_id, target, media_id, trigger, keywords, public_replies, status, created_by_user_id)
          VALUES ('own', 'b1', 'c1', 'post', '${media}', 'keywords', '["menu"]', '["Mine"]', 'active', 'u1');
      `)
      // The edit lands while Instagram answers.
      const real = globalThis.fetch
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
        if (String(args[0]).includes('/media?')) harness.current.sqlite.exec(`UPDATE reply_rule SET keywords = '["menu"]' WHERE id = '${made.id}'`)
        return real(...args)
      })
      await control('/__fake/instagram/comment', { account: STUDIO, media, from: FAN, text: 'guide' })
      spy.mockRestore()
      expect(rows(`SELECT target, keywords FROM reply_rule WHERE id = '${made.id}'`)).toEqual([{ target: 'next_post', keywords: '["menu"]' }])
    })

    it('answers both of two comments that arrive while it gets its post', async () => {
      await create({})
      const media = await publish()
      const ask = (from: string) => control('/__fake/instagram/comment', { account: STUDIO, media, from, text: 'guide' })
      await Promise.all([ask(FAN), ask('17841499999999992'), ask('17841499999999993')])
      expect(events()).toHaveLength(3)
    })
  })

  it('never answers a comment again when its rule is deleted during the second delivery, or through another brand', async () => {
    const first = await comment('link guide')
    await send((rows(`SELECT id FROM reply_event`)[0] as { id: string }).id)
    harness.current.sqlite.exec(`
      INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, keywords, public_replies, status, created_by_user_id)
        VALUES ('guide', 'b1', 'c1', 'all_posts', 'keywords', '["guide"]', '["Guide!"]', 'active', 'u1');
    `)
    await Promise.all([deleteReplyRule({ userId: 'u1' }, { ruleId: 'r1' }), ...[1, 2, 3].map(() => control('/__fake/instagram/redeliver', { comment: first.commentId }))])
    expect(events()).toEqual([])
    await deleteReplyRule({ userId: 'u1' }, { ruleId: 'guide' })
    harness.current.sqlite.exec(`
      INSERT INTO brand (id, owner_user_id, name) VALUES ('b2', 'u1', 'Side');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c2', 'b2', 'a1', 'instagram', 'active', '${REPLIES}', 'u1', 0);
      INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, keywords, public_replies, status, created_by_user_id)
        VALUES ('side', 'b2', 'c2', 'all_posts', 'keywords', '["link"]', '["Hi"]', 'active', 'u1');
    `)
    await control('/__fake/instagram/redeliver', { comment: first.commentId })
    expect(events()).toEqual([])
    await comment('link', { from: '17841499999999992' })
    expect(events()).toHaveLength(1)
  })

  it("queues Unified Login's comment_id shape once and answers it once", async () => {
    const first = await comment('link please', { field: 'comment_id' })
    expect(first.status).toBe(200)
    expect(events()).toEqual([{ comment: first.commentId, who: 'maya_k', text: 'link please', state: 'none' }])
    expect(await control('/__fake/instagram/redeliver', { comment: first.commentId })).toEqual({ status: 200 })
    expect(harness.started).toHaveLength(1)
    const [{ id }] = rows(`SELECT id FROM reply_event`) as { id: string }[]
    await send(id)
    await send(id)
    expect((await sends()).filter((x) => x.commentId === first.commentId).map((x) => x.kind)).toEqual(['public'])
    // Our reply's own webhook comes back as a comment under it, and is never answered.
    await new Promise((r) => setTimeout(r, 200))
    expect(events()).toEqual([{ comment: first.commentId, who: 'maya_k', text: 'link please', state: 'sent' }])
    // Even shaped like a top-level comment from someone else, a comment id we created is never answered.
    const [{ ours }] = rows(`SELECT reply_comment_id AS ours FROM reply_event`) as { ours: string }[]
    await receiveInstagramWebhook(
      signed({ object: 'instagram', entry: [{ id: STUDIO, changes: [{ field: 'comments', value: { comment_id: ours, text: 'link', from: { id: '17841499999999993' }, media: { id: MEDIA } } }] }] }),
    )
    expect(events()).toHaveLength(1)
  })

  it('takes the comment id from id or comment_id, id first, and drops a comment with neither', () => {
    const delivery = (value: Record<string, unknown>) => ({
      object: 'instagram',
      entry: [{ id: STUDIO, changes: [{ field: 'comments', value: { text: 'link', from: { id: FAN }, media: { id: MEDIA }, ...value } }] }],
    })
    const ids = (value: Record<string, unknown>) => parseInstagramDelivery(delivery(value)).comments.map((c) => c.id)
    expect(ids({ id: '17900000000000001' })).toEqual(['17900000000000001'])
    expect(ids({ comment_id: '17900000000000002' })).toEqual(['17900000000000002'])
    expect(ids({ id: '17900000000000001', comment_id: '17900000000000002' })).toEqual(['17900000000000001'])
    expect(ids({ id: null, comment_id: '17900000000000002' })).toEqual(['17900000000000002'])
    expect(ids({})).toEqual([])
    expect(ids({ id: null, comment_id: null })).toEqual([])
    expect(ids({ comment_id: 'not-a-number' })).toEqual([])
    // `id` comes first, so an invalid one isn't rescued by a valid comment_id.
    expect(ids({ id: 'not-a-number', comment_id: '17900000000000002' })).toEqual([])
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
    expect(await response.json()).toEqual({ received: 1, taps: 0 })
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
    expect(captured.mock.calls).toEqual([replied('sent')])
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
    expect(captured.mock.calls).toEqual([replied('failed'), replied('failed'), replied('failed')])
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
    expect(captured.mock.calls).toEqual([replied('failed'), REVOKED])
  })

  it('reports a token Instagram refuses while subscribing to comments', async () => {
    harness.current.sqlite.exec(`UPDATE social_connection SET replies_subscription_pending = 1`)
    await storeTokens('c1' as never, { accessToken: 'EAAdead', accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null })
    expect(await confirmRepliesSubscription('c1' as never)).toBe(false)
    expect(rows(`SELECT status FROM social_connection`)).toEqual([{ status: 'needs_reauth' }])
    expect(captured.mock.calls).toEqual([REVOKED])
  })

  it('leaves a connection the creator reconnected after the send alone, and its new token with it', async () => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'public', failure: 'auth' })
    const outcome = await sendPublicReply(eventId())
    await storeTokens('c1' as never, { accessToken: 'EAAnew', accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null }, new Date(Date.now() + 1000))
    await recordPublicReply(eventId(), outcome)
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'failed', code: 'reconnect' }])
    expect(rows(`SELECT status, (SELECT count(*) FROM connection_token) AS tokens FROM social_connection`)).toEqual([{ status: 'active', tokens: 1 }])
    expect(captured.mock.calls).toEqual([replied('failed')])
  })

  it('settles a row the recovery sweep called uncertain with the sure answer that arrives late', async () => {
    await comment('link')
    const outcome = await sendPublicReply(eventId())
    harness.current.sqlite.exec(`UPDATE reply_event SET reply_state = 'uncertain', failure_code = 'uncertain'`)
    await recordPublicReply(eventId(), outcome)
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'sent', code: null }])
    // The sweep reported this send when it called it uncertain.
    expect(captured).not.toHaveBeenCalled()
  })

  it("waits out Instagram's rate limit instead of failing, without touching the connection, and then sends", async () => {
    const { commentId } = await comment('link')
    await control('/__fake/instagram/fail', { send: 'public', failure: 'rate' })
    const now = Date.now()
    const outcome = await sendPublicReply(eventId(), 0, now)
    expect(outcome).toEqual({ state: 'waiting', until: now + 2 * 60_000, code: 'waiting_provider_limit', claimed: true })
    await recordPublicReply(eventId(), outcome)
    expect(rows(`SELECT reply_state AS state, failure_code AS code, wait_until AS until FROM reply_event`)).toEqual([
      { state: 'none', code: 'waiting_provider_limit', until: now + 2 * 60_000 },
    ])
    expect(rows(`SELECT status FROM social_connection`)).toEqual([{ status: 'active' }])
    expect(captured).not.toHaveBeenCalled()
    // Woken early, it keeps waiting; at the time, it sends.
    expect(await sendPublicReply(eventId(), 1, now + 60_000)).toMatchObject({ state: 'waiting', code: 'waiting_provider_limit' })
    await recordPublicReply(eventId(), await sendPublicReply(eventId(), 1, now + 2 * 60_000))
    expect(rows(`SELECT reply_state AS state, wait_until AS until FROM reply_event`)).toEqual([{ state: 'sent', until: null }])
    expect((await sends()).filter((x) => x.commentId === commentId)).toHaveLength(1)
  })

  it("puts a refused send back to waiting even when the sweep already called it uncertain", async () => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'public', failure: 'rate' })
    const outcome = await sendPublicReply(eventId())
    harness.current.sqlite.exec(`UPDATE reply_event SET reply_state = 'uncertain', failure_code = 'uncertain'`)
    await recordPublicReply(eventId(), outcome)
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'none', code: 'waiting_provider_limit' }])
  })

  it("keeps a reply that posted as sent when recording it first failed: the outcome is recorded again, not re-sent", async () => {
    await comment('link')
    const outcome = await sendPublicReply(eventId())
    expect(outcome.state).toBe('sent')
    expect(rows(`SELECT reply_state AS state FROM reply_event`)).toEqual([{ state: 'calling' }])
    await recordPublicReply(eventId(), outcome)
    await recordPublicReply(eventId(), outcome)
    expect(rows(`SELECT reply_state AS state FROM reply_event`)).toEqual([{ state: 'sent' }])
    expect(captured.mock.calls).toEqual([replied('sent')])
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

describe('Ask first', () => {
  const eventId = () => (rows(`SELECT id FROM reply_event`) as { id: string }[])[0].id
  /** The public reply and the button message, as the Workflow runs them. */
  const opening = async (id: string) => {
    await recordPublicReply(id, await sendPublicReply(id))
    await recordPrivateReply(id, await sendPrivateReply(id))
  }
  const link = async (id: string, now?: number) => recordLinkMessage(id, await sendLinkMessage(id, 0, now))
  const tap = (commentId: string, params: Record<string, string> = {}) =>
    control('/__fake/instagram/tap', { comment: commentId, ...params }) as Promise<{ status: number }>
  const state = () =>
    rows(`SELECT dm_state AS dm, link_state AS link, link_failure_code AS code, tapped_at IS NOT NULL AS tapped FROM reply_event`)

  beforeEach(() => {
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_mode = 'button', dm_text = 'Want the recipe?', dm_button_label = 'Send it',
      link_url = 'https://glendy.ai/recipe', link_dm_text = 'Here you go!', link_button_label = 'Open recipe'`)
  })

  it('sends a message with a button first, and the link only to whoever tapped it, once', async () => {
    const { commentId } = await comment('link')
    const id = eventId()
    await opening(id)
    const [first] = (await sends()).filter((x) => x.kind === 'private' && x.commentId === commentId)
    expect(first).toMatchObject({ message: 'Want the recipe?', button: { type: 'postback', title: 'Send it', payload: await signReplyPostback(STUDIO, id) } })
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 0 }])
    // Nothing goes out before the tap.
    await link(id)
    expect((await sends()).filter((x) => x.kind === 'link' && x.commentId === commentId)).toEqual([])

    expect(await tap(commentId)).toEqual({ status: 200 })
    expect(harness.started).toContain(`${id}-link`)
    await link(id)
    await link(id)
    expect((await sends()).filter((x) => x.kind === 'link' && x.commentId === commentId)).toEqual([
      expect.objectContaining({ message: 'Here you go!', recipientId: first.recipientId, button: { type: 'web_url', title: 'Open recipe', url: 'https://glendy.ai/recipe' } }),
    ])
    expect(state()).toEqual([{ dm: 'sent', link: 'sent', code: null, tapped: 1 }])
    // A second tap, or the same one delivered again, claims nothing.
    harness.started.length = 0
    await tap(commentId)
    expect(harness.started).toEqual([])
  })

  it('matches a tap reported with another message id by its sender and recipient, in either envelope (socialqueue #44, #45)', async () => {
    const { commentId } = await comment('link')
    await opening(eventId())
    await tap(commentId, { mid: 'other', format: 'changes' })
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 1 }])
    expect(harness.started).toContain(`${eventId()}-link`)
  })

  it('ignores a tap with another message id that lacks the recipient, or comes from someone else', async () => {
    const { commentId } = await comment('link')
    await opening(eventId())
    await tap(commentId, { mid: 'other', recipient: 'none' })
    await tap(commentId, { mid: 'other', sender: '9000000000000001' })
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 0 }])
  })

  it("ignores a payload that isn't signed for the account, and a tap once the rule stops asking first", async () => {
    await comment('link')
    const id = eventId()
    await opening(id)
    const [{ id: mid, recipientId }] = (await sends()).filter((x) => x.kind === 'private' && x.commentId === (rows(`SELECT comment_id AS c FROM reply_event`) as { c: string }[])[0].c)
    const deliver = (payload: string) =>
      receiveInstagramWebhook(signed({ object: 'instagram', entry: [{ id: STUDIO, messaging: [{ sender: { id: recipientId }, recipient: { id: STUDIO }, postback: { mid, payload } }] }] }))
    await deliver(await signReplyPostback('17841400000000001', id))
    await deliver(`gl:reply:${id}:${'0'.repeat(64)}`)
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 0 }])
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_mode = 'text'`)
    await deliver(await signReplyPostback(STUDIO, id))
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 0 }])
  })

  it('accepts a valid signed tap when the button DM is still calling, and a late recordPrivateReply is a safe no-op', async () => {
    const { commentId } = await comment('link')
    const id = eventId()
    await recordPublicReply(id, await sendPublicReply(id))
    const outcome = await sendPrivateReply(id)
    expect(await tap(commentId)).toEqual({ status: 200 })
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 1 }])
    await recordPrivateReply(id, outcome)
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 1 }])
    // The public reply, and the message the tap proved sent.
    expect(captured.mock.calls).toEqual([replied('sent'), replied('sent')])
    // A replayed tap sends nothing.
    expect(await tap(commentId)).toEqual({ status: 200 })
    expect(harness.started.filter((x) => x.endsWith('-link'))).toHaveLength(1)
  })

  it('caps TapTooEarly retries to 2 minutes instead of returning 500 forever', async () => {
    await comment('link')
    const id = eventId()
    const payload = await signReplyPostback(STUDIO, id)
    const deliver = (timestamp: number) =>
      receiveInstagramWebhook(
        signed({
          object: 'instagram',
          entry: [{ id: STUDIO, messaging: [{ sender: { id: FAN }, recipient: { id: STUDIO }, timestamp, postback: { mid: 'm_early', payload } }] }],
        }),
      )
    // While dm_state is still 'none', a fresh tap asks Meta to retry (500); one past 2 minutes drops cleanly (200).
    expect((await deliver(Date.now())).status).toBe(500)
    expect((await deliver(Date.now() - 3 * 60_000)).status).toBe(200)
    expect(state()).toEqual([{ dm: 'none', link: null, code: null, tapped: 0 }])
  })

  it('sends the link as text in the one private message when Instagram refuses the button', async () => {
    const { commentId } = await comment('link')
    await control('/__fake/instagram/fail', { send: 'private', failure: 'template' })
    await opening(eventId())
    expect((await sends()).filter((x) => x.kind === 'private' && x.commentId === commentId).map((x) => [x.message, x.button])).toEqual([['Here you go!\nhttps://glendy.ai/recipe', undefined]])
    expect(state()).toEqual([{ dm: 'sent', link: 'skipped', code: 'sent_as_text', tapped: 0 }])
    // No button went out, so there is nothing to tap and no link to start.
    await tap(commentId)
    expect(harness.started.filter((x) => x.endsWith('-link'))).toEqual([])
  })

  it("takes the tap's time in seconds, milliseconds or not at all, and ignores a tap over 24 hours old", async () => {
    await comment('link')
    const id = eventId()
    await opening(id)
    const [sent] = (await sends()).filter((x) => x.kind === 'private' && x.commentId === (rows(`SELECT comment_id AS c FROM reply_event`) as { c: string }[])[0].c)
    const deliver = (timestamp: unknown) =>
      receiveInstagramWebhook(
        signed({
          object: 'instagram',
          entry: [{ id: STUDIO, changes: [{ field: 'messaging_postbacks', value: { sender: { id: sent.recipientId }, recipient: { id: STUDIO }, timestamp, postback: { mid: sent.id, payload: (sent.button as { payload: string }).payload } } }] }],
        }),
      )
    await deliver(String(Math.floor(Date.now() / 1000) - 25 * 3600))
    await deliver(Date.now() - 25 * 3_600_000)
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 0 }])
    await deliver(null)
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 1 }])
    harness.current.sqlite.exec(`UPDATE reply_event SET tapped_at = NULL`)
    await deliver(String(Math.floor(Date.now() / 1000)))
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 1 }])
  })

  it('treats a valid signed tap for an uncertain button DM as proof it was sent and claims the tap once', async () => {
    const { commentId } = await comment('link')
    const id = eventId()
    await opening(id)
    harness.current.sqlite.exec(`UPDATE reply_event SET dm_state = 'uncertain', dm_failure_code = 'uncertain', link_state = NULL`)
    captured.mockClear()
    expect(await tap(commentId)).toEqual({ status: 200 })
    expect(captured).not.toHaveBeenCalled()
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 1 }])
    expect(harness.started.filter((x) => x.endsWith('-link'))).toHaveLength(1)
  })

  it('waits for the hourly private cap before sending the link', async () => {
    const { commentId } = await comment('link')
    const id = eventId()
    await opening(id)
    await tap(commentId)
    const now = Date.now()
    const windowStart = Math.floor(now / 3_600_000) * 3_600_000
    harness.current.sqlite.exec(`INSERT INTO reply_rate (key, window_start, count) VALUES ('private:${STUDIO}', ${windowStart}, 150)
      ON CONFLICT (key, window_start) DO UPDATE SET count = 150`)
    expect(await sendLinkMessage(id, 0, now)).toEqual({ state: 'waiting', until: windowStart + 3_600_000, code: 'waiting_limit' })
    expect(rows(`SELECT link_state AS link, link_failure_code AS code FROM reply_event`)).toEqual([{ link: 'none', code: 'waiting_limit' }])
  })

  it('never claims or fails a link that nobody tapped, even once the rule stops', async () => {
    await comment('link')
    const id = eventId()
    await opening(id)
    harness.current.sqlite.exec(`UPDATE reply_rule SET status = 'paused'`)
    await link(id)
    expect(state()).toEqual([{ dm: 'sent', link: 'none', code: null, tapped: 0 }])
  })

  it('sends the link only within 24 hours of the tap', async () => {
    const { commentId } = await comment('link')
    await opening(eventId())
    await tap(commentId)
    await link(eventId(), Date.now() + 24 * 3_600_000)
    expect(state()).toEqual([{ dm: 'sent', link: 'failed', code: 'window_closed', tapped: 1 }])
    expect((await sends()).filter((x) => x.kind === 'link' && x.commentId === commentId)).toEqual([])
  })
})

describe('the watermark', () => {
  const eventId = () => (rows(`SELECT id FROM reply_event`) as { id: string }[])[0].id
  const run = async (id: string) => {
    await recordPublicReply(id, await sendPublicReply(id))
    await recordPrivateReply(id, await sendPrivateReply(id))
  }
  const askFirst = () =>
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_mode = 'button', dm_text = 'Want the recipe?', dm_button_label = 'Send it',
      link_url = 'https://glendy.ai/recipe', link_dm_text = 'Here you go!', link_button_label = 'Open recipe'`)
  const plan = (periodEnd: number) =>
    harness.current.sqlite.exec(`INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, current_period_end, stripe_synced_at)
      VALUES ('sub_1', 'b1', 'u1', 'cus_1', 'active', ${periodEnd}, 0)`)
  const SIGNED = '\n\nthis message was sent with glendy.ai'

  // On: the rule's choice. Paid: off, with an entitled plan. Lapsed: off, but the plan ended, so sends sign again.
  describe.each([
    ['on', true, () => harness.current.sqlite.exec(`UPDATE reply_rule SET watermark = 1`)],
    ['off on a paid plan', false, () => (Object.assign(env, { BILLING_ENABLED: 'true' }), plan(Date.now() + 86_400_000))],
    ['off after the plan lapsed', true, () => (Object.assign(env, { BILLING_ENABLED: 'true' }), plan(Date.now() - 49 * 3_600_000))],
  ])('%s', (_, signed, setup) => {
    const sign = signed ? SIGNED : ''
    beforeEach(setup)

    it('signs the public reply and the text message, or not', async () => {
      harness.current.sqlite.exec(`UPDATE reply_rule SET dm_text = 'Here you go!', link_url = 'https://glendy.ai/recipe'`)
      const { commentId } = await comment('link please')
      await run(eventId())
      const sent = (await sends()).filter((x) => x.commentId === commentId)
      const reply = await pickPublicReply(commentId, ['Sent!', 'On its way!'])
      expect(sent.map((x) => [x.kind, x.message])).toEqual([
        ['public', reply + sign],
        ['private', 'Here you go!\nhttps://glendy.ai/recipe' + sign],
      ])
    })

    it("signs Ask first's first message and the link message after the tap", async () => {
      askFirst()
      const { commentId } = await comment('link')
      const id = eventId()
      await run(id)
      await control('/__fake/instagram/tap', { comment: commentId })
      await recordLinkMessage(id, await sendLinkMessage(id))
      const sent = (await sends()).filter((x) => x.commentId === commentId && x.kind !== 'public')
      expect(sent.map((x) => [x.kind, x.message, (x.button as { title: string }).title])).toEqual([
        ['private', 'Want the recipe?' + sign, 'Send it'],
        ['link', 'Here you go!' + sign, 'Open recipe'],
      ])
    })

    it('signs the link sent as text when Instagram refuses the button', async () => {
      askFirst()
      const { commentId } = await comment('link')
      await control('/__fake/instagram/fail', { send: 'private', failure: 'template' })
      await run(eventId())
      expect((await sends()).filter((x) => x.kind === 'private' && x.commentId === commentId).map((x) => x.message)).toEqual([
        'Here you go!\nhttps://glendy.ai/recipe' + sign,
      ])
    })
  })

  it('still sends a rule saved too long for its returning watermark, cutting only the text', async () => {
    Object.assign(env, { BILLING_ENABLED: 'true' })
    harness.current.sqlite.exec(`UPDATE reply_rule SET public_replies = '["${'a'.repeat(300)}"]', dm_text = '${'b'.repeat(880)}', link_url = 'https://glendy.ai/r'`)
    const { commentId } = await comment('link')
    await run(eventId())
    const [reply, dm] = (await sends()).filter((x) => x.commentId === commentId)
    expect(reply.message).toBe('a'.repeat(300) + SIGNED)
    expect(dm.message).toHaveLength(900)
    expect(dm.message.endsWith('b…\nhttps://glendy.ai/r' + SIGNED)).toBe(true)
    expect(rows(`SELECT reply_state AS reply, dm_state AS dm FROM reply_event`)).toEqual([{ reply: 'sent', dm: 'sent' }])
  })
})

describe('limits and windows', () => {
  const eventId = () => (rows(`SELECT id FROM reply_event`) as { id: string }[])[0].id
  const HOUR = 3_600_000

  it("waits for the next hour when the account's hourly cap is full, and sends nothing meanwhile", async () => {
    const now = Date.now()
    const windowStart = Math.floor(now / HOUR) * HOUR
    harness.current.sqlite.exec(`INSERT INTO reply_rate (key, window_start, count) VALUES ('public:${STUDIO}', ${windowStart}, 300)`)
    const { commentId } = await comment('link')
    const outcome = await sendPublicReply(eventId(), 0, now)
    expect(outcome).toEqual({ state: 'waiting', until: windowStart + HOUR, code: 'waiting_limit' })
    expect(rows(`SELECT reply_state AS state, failure_code AS code FROM reply_event`)).toEqual([{ state: 'none', code: 'waiting_limit' }])
    expect((await sends()).filter((x) => x.commentId === commentId)).toEqual([])
  })

  it('counts sends up to the cap and no further, per account, kind and hour', async () => {
    const now = Date.now()
    const windowStart = Math.floor(now / HOUR) * HOUR
    harness.current.sqlite.exec(`INSERT INTO reply_rate (key, window_start, count) VALUES ('public:${STUDIO}', ${windowStart}, 298)`)
    expect(await takeReplySlot('public', STUDIO, now)).toEqual({ ok: true })
    expect(await takeReplySlot('public', STUDIO, now)).toEqual({ ok: true })
    expect(await takeReplySlot('public', STUDIO, now)).toEqual({ ok: false, retryAt: windowStart + HOUR })
    expect(await takeReplySlot('private', STUDIO, now)).toEqual({ ok: true })
    expect(await takeReplySlot('public', STUDIO, windowStart + HOUR)).toEqual({ ok: true })
    expect(rows(`SELECT key, count FROM reply_rate ORDER BY key, window_start`)).toEqual([
      { key: `private:${STUDIO}`, count: 1 },
      { key: `public:${STUDIO}`, count: 300 },
      { key: `public:${STUDIO}`, count: 1 },
    ])
  })

  it("backs off Instagram's rate limit 2, 4, 8, then 15 minutes", () => {
    expect([0, 1, 2, 3, 4, 9].map((attempt) => providerRetryAt(0, attempt) / 60_000)).toEqual([2, 4, 8, 15, 15, 15])
  })

  it('fails a public reply whose wait would end past 30 days instead of waiting', async () => {
    const { commentId } = await comment('link')
    const late = Date.now() + 30 * 24 * HOUR - 60_000
    harness.current.sqlite.exec(`INSERT INTO reply_rate (key, window_start, count) VALUES ('public:${STUDIO}', ${Math.floor(late / HOUR) * HOUR}, 300)`)
    expect(await sendPublicReply(eventId(), 0, late)).toEqual({ state: 'skipped' })
    expect(rows(`SELECT reply_state AS state, failure_code AS code, wait_until AS until FROM reply_event`)).toEqual([
      { state: 'failed', code: 'rate_limited', until: null },
    ])
    expect((await sends()).filter((x) => x.commentId === commentId)).toEqual([])
  })

  it('fails a private reply that Instagram rate-limits too close to its 7-day window', async () => {
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_text = 'Here'`)
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'private', failure: 'rate' })
    const outcome = await sendPrivateReply(eventId(), 0, Date.now() + 7 * 24 * HOUR - 60_000)
    expect(outcome).toEqual({ state: 'failed', code: 'window_closed' })
    await recordPrivateReply(eventId(), outcome)
    expect(rows(`SELECT dm_state AS dm, dm_failure_code AS code FROM reply_event`)).toEqual([{ dm: 'failed', code: 'window_closed' }])
  })

  it('never sends a private reply more than 7 days after the comment, nor waits past it', async () => {
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_text = 'Here'`)
    const { commentId } = await comment('link')
    const late = Date.now() + 7 * 24 * HOUR
    await recordPrivateReply(eventId(), await sendPrivateReply(eventId(), 0, late))
    expect(rows(`SELECT dm_state AS dm, dm_failure_code AS code FROM reply_event`)).toEqual([{ dm: 'failed', code: 'window_closed' }])
    harness.current.sqlite.exec(`DELETE FROM reply_event`)
    await comment('link', { from: '17841499999999990' })
    // 10 minutes before the next hour, with the window closing 5 minutes later: the cap's wait would end past it.
    const windowStart = Math.floor(Date.now() / HOUR) * HOUR + 7 * 24 * HOUR
    const almost = windowStart + 50 * 60_000
    harness.current.sqlite.exec(`UPDATE reply_event SET received_at = ${almost + 5 * 60_000 - 7 * 24 * HOUR}`)
    harness.current.sqlite.exec(`INSERT INTO reply_rate (key, window_start, count) VALUES ('private:${STUDIO}', ${windowStart}, 150)`)
    await sendPrivateReply(eventId(), 0, almost)
    expect(rows(`SELECT dm_state AS dm, dm_failure_code AS code FROM reply_event`)).toEqual([{ dm: 'failed', code: 'window_closed' }])
    expect((await sends()).filter((x) => x.commentId === commentId && x.kind === 'private')).toEqual([])
  })

  it('stops answering while the account needs reconnecting, and resumes after a reconnect without touching the rule', async () => {
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'needs_reauth'`)
    await comment('link')
    expect(rows(`SELECT count(*) AS n FROM reply_event`)).toEqual([{ n: 0 }])
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'active'`)
    await storeTokens('c1' as never, { accessToken: await fakeToken(REPLIES.split(' ')), accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null })
    await comment('link', { from: '17841499999999989' })
    expect(rows(`SELECT count(*) AS n FROM reply_event`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT status FROM reply_rule`)).toEqual([{ status: 'active' }])
  })
})

describe('what the logs say about a send', () => {
  type Entry = Record<string, unknown>
  const eventId = () => (rows(`SELECT id FROM reply_event`) as { id: string }[])[0].id
  const state = () => rows(`SELECT reply_state AS reply, dm_state AS dm FROM reply_event`)
  let entries: Entry[]
  beforeEach(() => {
    entries = []
    for (const level of ['info', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((entry: unknown) => void entries.push({ level, ...(entry as Entry) }))
    }
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_text = 'A private hello'`)
    return () => vi.restoreAllMocks()
  })
  const meta = (status: number, error: Entry) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ error }), { status }))

  it.each([
    ['rate', 'transient', 'retrying'],
    ['rate_transient', 'transient', 'retrying'],
    ['auth', 'permission', 'failed'],
    ['permission', 'permission', 'failed'],
    ['messages_closed', 'permission', 'failed'],
    ['no_user', 'permanent', 'failed'],
    ['failed', 'permanent', 'failed'],
    ['window', 'permanent', 'failed'],
    ['already_replied', 'permanent', 'failed'],
    ['gone', 'unknown', 'failed'],
    ['temporary', 'unknown', 'uncertain'],
    ['lost', 'unknown', 'uncertain'],
  ])('classes %s as %s and ends %s; only a transient one is sent again, once', async (failure, failureClass, outcome) => {
    const { commentId } = await comment('link')
    await control('/__fake/instagram/fail', { send: 'private', failure })
    const now = Date.now()
    const dm = async (attempt: number, at: number) => recordPrivateReply(eventId(), await sendPrivateReply(eventId(), attempt, at))
    await dm(0, now)
    expect(entries).toMatchObject([{ outcome, failure_class: failureClass, reply_event_id: eventId(), rule_id: 'r1', connection_id: 'c1', channel: 'private_message', attempt: 1 }])
    // Run it twice more, as a retry and a stray restart would.
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'active'`)
    await dm(1, now + 3 * 60_000)
    await dm(1, now + 3 * 60_000)
    const sent = (await sends()).filter((s) => s.kind === 'private' && s.commentId === commentId)
    // `lost` did go out: that is why an unclear answer is never tried again.
    expect(sent).toHaveLength(failureClass === 'transient' || failure === 'lost' ? 1 : 0)
    expect(entries.slice(1)).toMatchObject(failureClass === 'transient' ? [{ level: 'info', outcome: 'sent', attempt: 2 }] : [])
  })

  it("keeps Meta's status, code, subcode, type, words and trace id", async () => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'public', failure: 'gone' })
    await send(eventId())
    expect(entries).toEqual([
      {
        level: 'error',
        message: 'Auto-reply failed',
        reply_event_id: eventId(),
        rule_id: 'r1',
        connection_id: 'c1',
        channel: 'public_reply',
        attempt: 1,
        outcome: 'failed',
        failure_code: 'failed',
        failure_class: 'unknown',
        platform_error_kind: 'bad_response',
        platform_http_status: 400,
        platform_error_code: 100,
        platform_error_subcode: 33,
        platform_error_type: 'OAuthException',
        platform_error_message: expect.stringContaining('Object does not exist'),
        platform_trace_id: 'fake',
      },
    ])
  })

  it('stops after the last retry', async () => {
    await comment('link')
    await control('/__fake/instagram/fail', { send: 'public', failure: 'rate' })
    await recordPublicReply(eventId(), await sendPublicReply(eventId(), MAX_PROVIDER_RETRIES))
    expect(entries).toMatchObject([{ outcome: 'failed', failure_code: 'rate_limited', failure_class: 'transient', attempt: MAX_PROVIDER_RETRIES + 1 }])
    expect(state()).toEqual([{ reply: 'failed', dm: 'none' }])
  })

  it('never writes what Meta quotes back: the token, the comment, the message or the username', async () => {
    await comment('link for Zoë')
    const access = await fakeToken(REPLIES.split(' '))
    await storeTokens('c1' as never, { accessToken: access, accessExpiresAt: null, refreshToken: null, refreshExpiresAt: null }, new Date(Date.now() + 1000))
    meta(400, { code: 100, message: `Malformed access token ${access} for maya_k: "link for Zoë" -> A private hello (access_token=abc.def) https://x.co/?t=1` })
    await sendPrivateReply(eventId())
    meta(400, { code: 190, message: `Malformed access token ${access} (access_token=abc.def) https://x.co/?t=1` })
    await sendPublicReply(eventId())
    const written = JSON.stringify(entries)
    expect(entries.map((e) => e.platform_error_message)).toEqual(['[withheld: it quotes private text]', 'Malformed access token [token] (access_token=[token]) [link]'])
    for (const secret of [access, 'maya_k', 'Zoë', 'private hello', 'abc.def', 'x.co']) expect(written).not.toContain(secret)
  })

  it('never follows a 5xx with a second message, even one that reads like a refused button or a rate limit', async () => {
    harness.current.sqlite.exec(`UPDATE reply_rule SET dm_mode = 'button', dm_button_label = 'Send it', link_url = 'https://glendy.ai', link_dm_text = 'Here', link_button_label = 'Open'`)
    await comment('link')
    const fetched = meta(500, { code: 100, message: 'button template' })
    await recordPrivateReply(eventId(), await sendPrivateReply(eventId()))
    expect(fetched).toHaveBeenCalledTimes(1)
    expect(state()).toEqual([{ reply: 'none', dm: 'uncertain' }])
    meta(503, { code: 4, message: 'limit' })
    expect(await sendPublicReply(eventId())).toEqual({ state: 'uncertain', code: 'uncertain' })
    expect(entries).toMatchObject([
      { outcome: 'uncertain', platform_http_status: 500, platform_error_code: 100 },
      { outcome: 'uncertain', platform_http_status: 503, platform_error_code: 4 },
    ])
  })

  it('names a timeout, and logs a send that ends before Instagram is asked', async () => {
    await comment('link')
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new DOMException('slow', 'TimeoutError'))
    await send(eventId())
    vi.mocked(globalThis.fetch).mockRestore()
    harness.current.sqlite.exec(`UPDATE reply_rule SET status = 'paused'`)
    await sendPrivateReply(eventId())
    expect(entries).toMatchObject([
      { outcome: 'uncertain', platform_network_error: 'TimeoutError' },
      { outcome: 'failed', channel: 'private_message', failure_code: 'access_ended', rule_id: 'r1' },
    ])
  })
})
