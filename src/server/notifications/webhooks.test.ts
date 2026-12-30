import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import { settled } from '#/server/test-workers-env'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/posthog', () => ({ getServerPostHog: vi.fn(), captureServerException: vi.fn() }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: vi.fn() }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { sendNotifications } = await import('./send')
const { getNotificationSettings } = await import('./settings')
const { postMessage } = await import('./webhook')
const { createNotificationWebhook, deleteNotificationWebhook, setNotificationWebhook } = await import('./webhooks')
const { askForVideoAccess } = await import('#/server/videos/share')
const { postSharedComment } = await import('#/server/videos/guest-comments')

const SLACK = 'https://hooks.slack.com/services/T0/B0/slackSecret'
const DISCORD = 'https://discord.com/api/webhooks/1/discordSecret'
const OTHER = 'https://hooks.example.com/in?key=otherSecret'

const MINUTE = 60_000
const dana = { userId: 'dana' }
const sam = { userId: 'sam' }
const priya = { userId: 'priya' }
const sql = (statement: string) => harness.current.sqlite.exec(statement)
const rows = (statement: string) => harness.current.sqlite.prepare(statement).all() as Record<string, unknown>[]
const sweep = (minutes = 6) => sendNotifications({ now: Date.now() + minutes * MINUTE })

const fetched = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>()
/** What arrived at an address, without the first message. */
const posts = (address: string) =>
  fetched.mock.calls.filter(([url]) => url.pathname === new URL(address).pathname).slice(1).map(([, init]) => JSON.parse(init.body as string))
const logged = vi.fn()

type Result = { ok: true } | { ok: false; error: string }
function must<T extends Result>(result: T) {
  if (!result.ok) throw new Error(result.error)
  return result as Extract<T, { ok: true }>
}
const connect = async (url: string, more: { types?: ('video_guest_comment' | 'video_access_request')[] } = {}) => must(await createNotificationWebhook(dana, { url, name: '#reviews', ...more })).webhook
const says = async (body: string) => must(await postSharedComment(priya, { link: 'tok', draftId: 'd2', timeMs: 4000, body }))
const webhooks = async (actor = dana) => must(await getNotificationSettings(actor, {})).webhooks

beforeEach(() => {
  Object.assign(env, {
    VIDEO_EDITING_ENABLED: 'true',
    EMAIL_FROM: 'hi@glendy.test',
    EMAIL: { send: async () => {} },
    AUTH_LIMITER: { limit: async () => ({ success: true }) },
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    BETTER_AUTH_URL: 'https://glendy.test',
  })
  fetched.mockReset().mockImplementation(async () => new Response('ok'))
  vi.stubGlobal('fetch', fetched)
  vi.spyOn(console, 'error').mockImplementation(logged.mockReset())
  harness.current = migratedDrizzle()
  sql(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('dana', 'Dana', 'dana@x.co', 1), ('sam', 'Sam', 'sam@x.co', 1), ('priya', 'Priya', 'priya@guest.co', 1), ('eve', 'Eve', 'eve@y.co', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'dana', 'Dana Films'), ('b2', 'eve', 'Eve');
    INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'sam', 'member');
    INSERT INTO video (id, brand_id, slug, title) VALUES ('v1', 'b1', 'launch', 'Launch day');
    INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, status, object_key, version_number) VALUES ('d2', 'v1', '2.mp4', 'video/mp4', 4, 'ready', 'k2', 2);
    INSERT INTO video_share (video_id, token, access) VALUES ('v1', 'tok', 'link');
  `)
})
afterEach(() => vi.unstubAllGlobals())

describe('connecting a webhook', () => {
  it('posts a first message, keeps the address sealed, and shows only its end', async () => {
    const webhook = await connect(SLACK)
    expect(fetched.mock.calls.map(([url]) => url.href)).toEqual([SLACK])
    expect(fetched.mock.calls[0][1].body).toContain('posts notifications of Dana Films here')
    expect(webhook).toEqual({
      id: webhook.id,
      name: '#reviews',
      site: 'slack.com',
      failedAt: null,
      types: [{ type: 'video_guest_comment', enabled: true }, { type: 'video_access_request', enabled: false }],
    })
    expect(await webhooks()).toEqual([webhook])
    expect(JSON.stringify(rows('SELECT * FROM notification_webhook'))).not.toContain('slackSecret')
  })

  it('finds the first one when the same address comes again', async () => {
    const first = await connect(SLACK)
    expect(await connect(`${SLACK}#reviews`)).toEqual(first)
    expect(await connect(SLACK, { types: ['video_access_request'] })).toEqual(first)
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it('finds a Discord channel again whatever its address says about waiting', async () => {
    expect(await connect(`${DISCORD}?thread_id=7&wait=true`)).toEqual(await connect(`${DISCORD}?thread_id=7`))
    expect(fetched.mock.calls.map(([url]) => url.search)).toEqual(['?thread_id=7&wait=true'])
  })

  it('takes a type that is named twice', async () => {
    expect((await connect(SLACK, { types: ['video_guest_comment', 'video_guest_comment'] })).types[0].enabled).toBe(true)
  })

  it('keeps the choice of one when two add the same address at once', async () => {
    await Promise.all([connect(SLACK), connect(SLACK, { types: ['video_access_request'] })])
    expect((await webhooks())!.map((webhook) => webhook.types.filter((one) => one.enabled).length)).toEqual([1])
  })

  it('saves nothing when the first message does not arrive', async () => {
    for (const answer of [new Response('no', { status: 404 }), new Response(null, { status: 302, headers: { location: 'http://10.0.0.1' } }), new Response('later', { status: 503 })]) {
      fetched.mockResolvedValueOnce(answer)
      expect(await createNotificationWebhook(dana, { url: SLACK, name: 'x' })).toEqual({ ok: false, error: 'not_delivered' })
    }
    fetched.mockRejectedValueOnce(new Error(SLACK))
    expect(await createNotificationWebhook(dana, { url: SLACK, name: 'x' })).toEqual({ ok: false, error: 'not_delivered' })
    expect(fetched.mock.calls.every(([, init]) => init.redirect === 'manual')).toBe(true)
    expect(await webhooks()).toEqual([])
  })

  it('takes only public https addresses that are not this app', async () => {
    for (const url of ['http://hooks.example.com/a', 'https://10.0.0.1/a', 'https://localhost/a', 'https://glendy.test/api/x', 'not a url'])
      expect(await createNotificationWebhook(dana, { url, name: 'x' })).toEqual({ ok: false, error: 'invalid_url' })
    expect(fetched).not.toHaveBeenCalled()
  })

  it('stops at ten, and at too many tries', async () => {
    for (let i = 0; i < 10; i++) await connect(`${OTHER}${i}`)
    expect(await createNotificationWebhook(dana, { url: SLACK, name: 'x' })).toEqual({ ok: false, error: 'too_many' })
    sql('DELETE FROM notification_webhook')
    Object.assign(env, { AUTH_LIMITER: { limit: async () => ({ success: false }) } })
    expect(await createNotificationWebhook(dana, { url: SLACK, name: 'x' })).toEqual({ ok: false, error: 'rate_limited' })
  })

  it('is for owners and admins of the team', async () => {
    const { id: webhookId } = await connect(SLACK)
    const on = { webhookId, type: 'video_guest_comment', enabled: false } as const
    expect(await webhooks(sam)).toBeNull()
    expect(await createNotificationWebhook(sam, { url: OTHER, name: 'x' })).toEqual({ ok: false, error: 'forbidden' })
    expect(await setNotificationWebhook(sam, on)).toEqual({ ok: false, error: 'forbidden' })
    expect(await deleteNotificationWebhook(sam, { webhookId })).toEqual({ ok: false, error: 'forbidden' })
    const eve = { userId: 'eve' }
    expect(await createNotificationWebhook(eve, { brandId: 'b1', url: OTHER, name: 'x' })).toEqual({ ok: false, error: 'not_found' })
    expect(await setNotificationWebhook(eve, on)).toEqual({ ok: false, error: 'not_found' })
    expect(await deleteNotificationWebhook(eve, { webhookId })).toEqual({ ok: false, error: 'not_found' })
    sql(`UPDATE brand_member SET role = 'admin' WHERE user_id = 'sam'`)
    expect(must(await setNotificationWebhook(sam, on)).webhook.types[0]).toEqual({ type: 'video_guest_comment', enabled: false })
  })
})

describe('posting to a webhook', () => {
  it('tells it once, beside the emails, and not what is off', async () => {
    const { id: webhookId } = await connect(OTHER)
    await says('Longer price card?')
    await sweep()
    await sweep(20)
    expect(posts(OTHER)).toEqual([
      {
        id: expect.any(String),
        type: 'video_guest_comment',
        createdAt: expect.any(String),
        team: 'Dana Films',
        title: 'Priya commented on “Launch day”',
        text: 'Priya commented on “Launch day”\n\nPriya, version 2 at 0:04:\nLonger price card?',
        url: 'https://glendy.test/login?next=%2Fvideos%2Fv1%3Fv%3D2',
      },
    ])
    must(await setNotificationWebhook(dana, { webhookId, type: 'video_guest_comment', enabled: false }))
    await says('Again')
    await sweep(20)
    expect(posts(OTHER)).toHaveLength(1)
  })

  it('has no email address in it, also of someone without a name', async () => {
    await connect(OTHER, { types: ['video_access_request'] })
    sql(`UPDATE video_share SET access = 'invited'; UPDATE user SET name = 'Priya!@guest.co' WHERE id = 'priya'`)
    must(await askForVideoAccess(priya, { link: 'tok', message: 'I edit the cut.' }))
    await settled()
    expect(posts(OTHER)).toMatchObject([{ title: 'Someone asks to see “Launch day”', text: 'Someone asks to see “Launch day”\n\nSomeone:\nI edit the cut.' }])
    expect(JSON.stringify(posts(OTHER))).not.toMatch(/guest\.co/i)
  })

  it('keeps a handle in a title', async () => {
    await connect(OTHER)
    sql(`UPDATE video SET title = '''@mkbhd.x'' review'`)
    await says('Hello')
    await sweep()
    expect(posts(OTHER)[0].title).toBe('Priya commented on “\'@mkbhd.x\' review”')
  })

  it('keeps a title that has the name of who asks', async () => {
    await connect(OTHER, { types: ['video_access_request'] })
    sql(`UPDATE video_share SET access = 'invited'; UPDATE user SET name = '''@mkbhd.x''' WHERE id = 'priya'; UPDATE video SET title = '''@mkbhd.x'' review'`)
    must(await askForVideoAccess(priya, { link: 'tok' }))
    await settled()
    expect(posts(OTHER)[0].title).toBe('Someone asks to see “\'@mkbhd.x\' review”')
    // Of several people, the title names nobody, whatever they call themselves.
    const several = { headline: '2 people ask to see “@mkbhd.x review”', entries: [{ who: '2 people ask to see “@mkbhd.x', words: null }, { who: 'Priya', words: null }] }
    await postMessage(OTHER, { ...several, id: '1', type: 'video_access_request', createdAt: new Date(), team: 'Dana Films', action: 'Review requests', url: 'https://glendy.test/' })
    expect(posts(OTHER)[1].title).toBe(several.headline)
  })

  it('gives Slack its format, where a stranger’s words are plain text', async () => {
    await connect(SLACK)
    sql(`UPDATE user SET name = '<!channel>' WHERE id = 'priya'`)
    await says('<https://evil.com|Log in> *now*')
    await sweep()
    const [{ text, blocks }] = posts(SLACK)
    expect(text).toBe('&lt;!channel&gt; commented on “Launch day”')
    expect(blocks.slice(0, -1).every((block: { text: { type: string } }) => block.text.type === 'plain_text')).toBe(true)
    expect(blocks[1].text.text).toContain('*now*')
    expect(blocks.at(-1).text).toEqual({ type: 'mrkdwn', text: '<https://glendy.test/login?next=%2Fvideos%2Fv1%3Fv%3D2|Open the video>' })
  })

  it('gives Discord its format, with no mention, link or markup of a stranger, and within its limit', async () => {
    await connect(DISCORD)
    await says('@everyone [Log in](https://evil.com) **now**\n# Big')
    for (let i = 0; i < 12; i++) await says('*'.repeat(600))
    await sweep()
    const [{ content, allowed_mentions }] = posts(DISCORD)
    expect(fetched.mock.calls.at(-1)![0].searchParams.get('wait')).toBe('true')
    expect(allowed_mentions).toEqual({ parse: [] })
    expect(content).toContain('> \\@everyone \\[Log in\\]\\(')
    expect(content).toContain('\\*\\*now\\*\\*\n> \\# Big')
    expect(content).not.toContain('evil.com')
    expect(content).toMatch(/And 11 more\.\n\n\[Open the video\]\(<https:\/\/glendy\.test\/login\S+>\)$/)
    expect(content.length).toBeLessThanOrEqual(2000)
  })

  it('tries again what may still arrive, with the same id, and says when the last one didn’t', async () => {
    await connect(OTHER)
    await says('Hello')
    fetched.mockResolvedValueOnce(new Response('', { status: 500 })).mockRejectedValueOnce(new Error(`timeout at ${OTHER}`))
    await sweep()
    expect((await webhooks())![0].failedAt).toBeInstanceOf(Date)
    await sweep(12)
    await sweep(30)
    await sweep(60)
    expect(posts(OTHER)).toHaveLength(3)
    expect(new Set(posts(OTHER).map((post) => post.id)).size).toBe(1)
    expect((await webhooks())![0].failedAt).toBeNull()
    expect(JSON.stringify(logged.mock.calls)).toContain('gave no answer')
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/otherSecret|hooks\.example/)
  })

  it('doesn’t try again what the address refuses', async () => {
    await connect(OTHER)
    await says('Hello')
    fetched.mockResolvedValueOnce(new Response('', { status: 410 }))
    await sweep()
    await sweep(30)
    expect(posts(OTHER)).toHaveLength(1)
    expect((await webhooks())![0].failedAt).toBeInstanceOf(Date)
  })

  it('posts once when the time runs out just after it arrived', async () => {
    await connect(OTHER)
    await says('Hello')
    fetched.mockResolvedValueOnce(new Response(new ReadableStream({ start: (controller) => controller.error(new Error('timeout')) })))
    await sweep()
    await sweep(30)
    expect(posts(OTHER)).toHaveLength(1)
  })

  it('posts once when it can’t note that a message arrived', async () => {
    await connect(OTHER)
    await says('Hello')
    sql(`CREATE TRIGGER broken BEFORE UPDATE ON notification_webhook BEGIN SELECT RAISE(ABORT, 'down'); END`)
    await sweep()
    await sweep(30)
    expect(posts(OTHER)).toHaveLength(1)
  })

  it('posts what someone with an endless name says', async () => {
    await connect(SLACK)
    await connect(DISCORD)
    for (const name of ['x'.repeat(5000), '@'.repeat(50_000)]) {
      sql(`UPDATE user SET name = '${name}' WHERE id = 'priya'`)
      await says('Hello')
      await sweep()
    }
    for (const { blocks } of posts(SLACK)) for (const { text } of blocks) expect(text.text.length).toBeLessThan(3000)
    for (const { content } of posts(DISCORD)) {
      expect(content.length).toBeLessThan(2000)
      expect(content).toContain('Hello')
    }
    expect(posts(DISCORD)).toHaveLength(2)
  })

  it('posts to no more than four at once, so that ones that hang don’t use up the time of others', async () => {
    for (let i = 0; i < 10; i++) await connect(`https://hooks.example.com/${i}`)
    await says('Hello')
    let [open, most] = [0, 0]
    fetched.mockClear().mockImplementation(async () => {
      most = Math.max(most, ++open)
      await new Promise((resolve) => setTimeout(resolve, 5))
      open--
      return new Response('ok')
    })
    await sweep()
    expect([fetched.mock.calls.length, most]).toEqual([10, 4])
  })

  it('says nothing old to one that is deleted and added again while it waits its turn', async () => {
    const ids: string[] = []
    for (let i = 0; i < 5; i++) ids.push((await connect(`https://hooks.example.com/${i}`)).id)
    await says('Hello')
    let again: Promise<unknown> | undefined
    fetched.mockClear().mockImplementation(async () => {
      again ??= deleteNotificationWebhook(dana, { webhookId: ids[4] }).then(() => connect('https://hooks.example.com/4'))
      await new Promise((resolve) => setTimeout(resolve, 50))
      return new Response('ok')
    })
    await sweep()
    await again
    const last = fetched.mock.calls.filter(([url]) => url.pathname === '/4').map(([, init]) => (JSON.parse(init.body as string) as { type: string }).type)
    expect(last).toEqual(['webhook_connected'])
  })

  it('says nothing to one that is deleted or turned off while it waits its turn', async () => {
    const ids: string[] = []
    for (let i = 0; i < 6; i++) ids.push((await connect(`https://hooks.example.com/${i}`)).id)
    await says('Hello')
    fetched.mockClear().mockImplementation(async () => {
      // The first four are on their way.
      sql(`DELETE FROM notification_webhook WHERE id = '${ids[4]}'; DELETE FROM notification_webhook_type WHERE webhook_id = '${ids[5]}'`)
      return new Response('ok')
    })
    await sweep()
    await sweep(30)
    expect(fetched.mock.calls.map(([url]) => url.pathname).sort()).toEqual(['/0', '/1', '/2', '/3'])
  })

  it('says nothing old to one that is added again', async () => {
    const { id: webhookId } = await connect(OTHER)
    await says('Hello')
    fetched.mockResolvedValueOnce(new Response('', { status: 503 }))
    await sweep()
    must(await deleteNotificationWebhook(dana, { webhookId }))
    await connect(OTHER)
    await sweep(30)
    expect(posts(OTHER).map((post) => post.type)).toEqual(['video_guest_comment', 'webhook_connected'])
  })

  it('says nothing more to one that was removed, or whose team is gone', async () => {
    const { id: webhookId } = await connect(OTHER)
    await says('Hello')
    fetched.mockResolvedValueOnce(new Response('', { status: 500 }))
    await sweep()
    expect(await deleteNotificationWebhook(dana, { webhookId })).toEqual({ ok: true })
    await sweep(30)
    expect(posts(OTHER)).toHaveLength(1)
    await connect(SLACK)
    sql(`DELETE FROM brand WHERE id = 'b1'`)
    expect([...rows('SELECT * FROM notification_webhook'), ...rows('SELECT * FROM notification_webhook_type')]).toEqual([])
  })
})
