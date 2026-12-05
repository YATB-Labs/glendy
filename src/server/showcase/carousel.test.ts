import { env } from 'cloudflare:workers'
import { beforeEach, expect, it, vi } from 'vitest'
import { DEMO_CAROUSEL } from '#/lib/landing-demo'
import { fullBleedImage } from '#/lib/carousel-doc'
import { boardSql, docRowsSql, migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { getShowcaseCarousel } = await import('./carousel')

// The generated Env types these as wrangler.jsonc's values; tests set others.
const configure = (account: string | undefined, carousel: string | undefined) => Object.assign(env, { SHOWCASE_ACCOUNT: account, SHOWCASE_CAROUSEL: carousel })

const call = (id: string, name: string, args: object) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })
const MESSAGES = [
  [0, 'user', [{ role: 'user', content: 'Turn this video into an Instagram carousel in my style, yatb.' }]],
  [1, 'assistant', [{ role: 'assistant', content: 'On it.', toolCalls: [call('t1', 'get_style', { title: 'yatb' }), call('t2', 'write_slide', { index: 0 })] }]],
  [2, 'user', [{ role: 'tool', toolCallId: 't1', content: '{}', metadata: { styleTitle: 'yatb' } }, { role: 'tool', toolCallId: 't2', content: '{}' }]],
] as const

beforeEach(() => {
  configure('tiktok:dana.cooks', 'k1')
  harness.current = migratedDrizzle()
  const photo = { ...DEMO_CAROUSEL, title: 'With a photo', slides: [{ id: 'sl_photo0001', layers: [fullBleedImage('ph_abcdefgh', '4:5'), ...DEMO_CAROUSEL.slides[0].layers] }] }
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks'), ('a2', 'tiktok', 'union-2', 'eve.eats');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c1', 'b1', 'a1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u1', 0), ('c2', 'b2', 'a2', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u2', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, duration_ms, posted_at, cover_key) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://t/1', 'video', '3 AI agents', 153000, 1000, 'cover-p1'),
      ('x1', 'tiktok', 'a2', 'w1', 'https://t/x', 'video', 'Someone else', 20000, 2000, 'cover-x1');
    ${boardSql('bd1', 'b1', 'p1', 'u1')}
    ${boardSql('bdx', 'b2', 'x1', 'u2')}
    INSERT INTO carousel (id, board_id, brand_id, created_by_user_id, status) VALUES
      ('k1', 'bd1', 'b1', 'u1', 'draft'), ('k2', 'bd1', 'b1', 'u1', 'generating'), ('k3', 'bd1', 'b1', 'u1', 'draft'), ('kx', 'bdx', 'b2', 'u2', 'draft');
    ${docRowsSql('k1', { ...DEMO_CAROUSEL, title: '3 AI agents I use' })}
    ${docRowsSql('k3', photo)}
    ${docRowsSql('kx', { ...DEMO_CAROUSEL, title: 'Not ours', slides: [{ id: 'sl_notours01', layers: [] }] })}
  `)
  // The task that drafted k1, with its messages, from the brief Glendy wrote.
  harness.current.sqlite.exec(`
    INSERT INTO chat_message (id, board_id, seq, role, content, turn_id) VALUES ('m0', 'bd1', 0, 'user', '[]', 't1');
    INSERT INTO glendy_turn (id, board_id, trigger_message_id, status) VALUES ('t1', 'bd1', 'm0', 'done');
    INSERT INTO glendy_task (id, turn_id, board_id, kind, key, carousel_id, input, status) VALUES ('tk1', 't1', 'bd1', 'create', 'c1', 'k1', '{}', 'done');
  `)
  const insert = harness.current.sqlite.prepare(`INSERT INTO glendy_task_message (id, task_id, seq, role, content) VALUES (?, 'tk1', ?, ?, ?)`)
  for (const [seq, role, content] of MESSAGES) insert.run(`tm${seq}`, seq, role, JSON.stringify(content))
})

it('returns the showcase draft with its conversation done and under way, part for part', async () => {
  const result = await getShowcaseCarousel()
  if (!result.ok) throw new Error(result.error)
  const { messages, ...rest } = result.carousel
  expect(rest).toEqual({ title: '3 AI agents I use', doc: { ...DEMO_CAROUSEL, title: '3 AI agents I use' }, postId: 'p1', video: { platform: 'tiktok', handle: 'dana.cooks', caption: '3 AI agents', durationMs: 153000, hasCover: true }, styleTitle: 'yatb' })
  const steps = (views: typeof messages.done) => views.flatMap((m) => m.parts).map((p) => (p.type === 'step' ? [p.label, p.status] : p.text))
  expect(steps(messages.done)).toEqual(['Turn this video into an Instagram carousel in my style, yatb.', 'On it.', ['Read your style: yatb', 'done'], ['Wrote slide 1', 'done']])
  expect(steps(messages.doing)).toEqual(['Turn this video into an Instagram carousel in my style, yatb.', 'On it.', ['Reading your style', 'running'], ['Writing slide 1', 'running']])
})

it("is not found for a draft still being written, or one made from another account's video", async () => {
  for (const id of ['k2', 'kx', 'nope']) {
    configure('tiktok:dana.cooks', id)
    expect(await getShowcaseCarousel()).toEqual({ ok: false, error: 'not_found' })
  }
})

it('is not found once the account is disconnected, and not configured without both settings', async () => {
  harness.current.sqlite.exec(`UPDATE social_connection SET status = 'disconnected' WHERE id = 'c1'`)
  expect(await getShowcaseCarousel()).toEqual({ ok: false, error: 'not_found' })
  configure('tiktok:dana.cooks', '')
  expect(await getShowcaseCarousel()).toEqual({ ok: false, error: 'not_configured' })
  configure('', 'k1')
  expect(await getShowcaseCarousel()).toEqual({ ok: false, error: 'not_configured' })
})

it('refuses a carousel with photos, which the public page cannot show', async () => {
  configure('tiktok:dana.cooks', 'k3')
  expect(await getShowcaseCarousel()).toEqual({ ok: false, error: 'has_photos' })
})
