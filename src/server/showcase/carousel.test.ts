import { env } from 'cloudflare:workers'
import { beforeEach, expect, it, vi } from 'vitest'
import { slidePhotos } from '#/lib/carousel-doc'
import { DEMO_CAROUSEL as SNAPSHOT } from '#/lib/landing-demo'
import { migratedDrizzle } from '#/server/db/test-db'

// The snapshot's cover shows a photo, which the showcase refuses, so the fixture is the rest of it.
const DEMO_CAROUSEL = { ...SNAPSHOT, slides: SNAPSHOT.slides.filter((s) => !slidePhotos(s).length) }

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
  const doc = JSON.stringify(DEMO_CAROUSEL).replaceAll("'", "''")
  const photo = JSON.stringify({ ...DEMO_CAROUSEL, slides: [{ ...DEMO_CAROUSEL.slides[0], layers: [{ id: 'ly_photo001', type: 'photo', x: 0, y: 0, w: 1, h: 1, rotation: 0, opacity: 1, photoId: 'ph_abcdefgh', crop: { zoom: 1, cx: 0.5, cy: 0.5 } }] }] }).replaceAll("'", "''")
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'tiktok', 'union-1', 'dana.cooks'), ('a2', 'tiktok', 'union-2', 'eve.eats');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c1', 'b1', 'a1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u1', 0), ('c2', 'b2', 'a2', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'u2', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, duration_ms, posted_at, cover_key) VALUES
      ('p1', 'tiktok', 'a1', 'v1', 'https://t/1', 'video', '3 AI agents', 153000, 1000, 'cover-p1'),
      ('x1', 'tiktok', 'a2', 'w1', 'https://t/x', 'video', 'Someone else', 20000, 2000, 'cover-x1');
    INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('v1', 'b1', 'p1', 'u1', 'ready'), ('vx', 'b2', 'x1', 'u2', 'ready');
    INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title, doc) VALUES
      ('k1', 'v1', 'b1', 'u1', 'draft', '3 AI agents I use', '${doc}'),
      ('k2', 'v1', 'b1', 'u1', 'generating', '', '${doc}'),
      ('k3', 'v1', 'b1', 'u1', 'draft', 'With a photo', '${photo}'),
      ('kx', 'vx', 'b2', 'u2', 'draft', 'Not ours', '${doc}');
    INSERT INTO carousel_conversation (id, carousel_id, title, created_by_user_id) VALUES ('draft-k1', 'k1', 'Convert to carousel', 'u1');
  `)
  const insert = harness.current.sqlite.prepare('INSERT INTO carousel_message (id, conversation_id, seq, role, content) VALUES (?, ?, ?, ?, ?)')
  for (const [seq, role, content] of MESSAGES) insert.run(`m${seq}`, 'draft-k1', seq, role, JSON.stringify(content))
})

it('returns the showcase draft with its conversation done and under way, part for part', async () => {
  const result = await getShowcaseCarousel()
  if (!result.ok) throw new Error(result.error)
  const { messages, ...rest } = result.carousel
  expect(rest).toEqual({ title: '3 AI agents I use', doc: DEMO_CAROUSEL, postId: 'p1', video: { platform: 'tiktok', handle: 'dana.cooks', caption: '3 AI agents', durationMs: 153000, hasCover: true }, styleTitle: 'yatb' })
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
