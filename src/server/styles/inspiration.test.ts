import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inspirationState } from '#/lib/styles'
import { migratedDrizzle } from '#/server/db/test-db'
import { parsePostUrl, resolvePostUrl } from '#/server/posts/url'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { createStyle, getStyle, listStyles } = await import('./styles')
const { addInspirationCarousel, inspirationSlideKey, removeInspirationCarousel, retryInspirationCarousel } = await import('./inspiration')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()
const exec = (sql: string) => harness.current.sqlite.exec(sql)

// The PROCESS Workflow is recorded, not run; each test sets the post's progress itself.
const started: string[] = []
Object.assign(env, {
  PROCESS: {
    create: async ({ id }: { id: string }) => {
      if (started.includes(id)) throw new Error('instance.already_exists')
      started.push(id)
    },
  },
})

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const S1 = uuid(1)
const PHOTO = 'https://www.tiktok.com/@studio.notes/photo/7300000000000000001'
const add = (url = PHOTO, actor = dana, styleId = S1) => addInspirationCarousel(actor, { styleId, url })
const postId = () => (rows(`SELECT id FROM post WHERE platform_post_id = '7300000000000000001'`)[0] as { id: string }).id

beforeEach(async () => {
  started.length = 0
  harness.current = migratedDrizzle()
  exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');`)
  await createStyle(dana, { id: S1, title: 'Listicle' })
  await createStyle(eve, { id: uuid(2), title: 'Mine' })
})

afterEach(() => vi.unstubAllGlobals())

describe('post URLs', () => {
  it.each([
    ['https://www.tiktok.com/@studio.notes/photo/7300000000000000001?is_from_webapp=1', 'tiktok', '7300000000000000001', 'https://www.tiktok.com/@studio.notes/photo/7300000000000000001'],
    ['https://m.tiktok.com/@chef.marco/video/7300000000000000002', 'tiktok', '7300000000000000002', 'https://www.tiktok.com/@chef.marco/video/7300000000000000002'],
    ['https://www.instagram.com/p/DAbc_12-x/?img_index=1', 'instagram', 'DAbc_12-x', 'https://www.instagram.com/p/DAbc_12-x/'],
    ['https://instagram.com/reels/C9xyz/', 'instagram', 'C9xyz', 'https://www.instagram.com/reel/C9xyz/'],
    ['https://www.instagram.com/daily.design.tips/p/DAbc/', 'instagram', 'DAbc', 'https://www.instagram.com/p/DAbc/'],
  ])('reads %s', (url, platform, platformPostId, permalink) => {
    expect(parsePostUrl(url)).toMatchObject({ platform, platformPostId, permalink })
  })

  it.each(['https://www.tiktok.com/@studio.notes', 'https://www.instagram.com/daily.design.tips/', 'https://example.com/p/abc', 'https://www.instagram.com/p/17900000000000001/', 'not a url', 'ftp://tiktok.com/@a/video/1'])(
    'refuses %s',
    (url) => expect(parsePostUrl(url)).toBeNull(),
  )

  it('follows a TikTok share link one redirect', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 301, headers: { location: `${PHOTO}?_r=1` } }))
    expect(await resolvePostUrl('https://vm.tiktok.com/ZMabc123/')).toMatchObject({ platform: 'tiktok', platformPostId: '7300000000000000001' })
  })
})

describe('inspirationState', () => {
  it.each([
    [null, null, 'processing'],
    ['downloading', 'carousel', 'processing'],
    ['downloading', 'video', 'not_a_carousel'],
    ['ready', 'image', 'not_a_carousel'],
    ['failed', null, 'failed'],
    ['ready', 'carousel', 'ready'],
  ] as const)('a post %s as %s is %s', (processStatus, mediaType, state) => {
    expect(inspirationState({ processStatus, mediaType })).toBe(state)
  })
})

describe('addInspirationCarousel', () => {
  it('links a pasted post, starts its download once, and is idempotent', async () => {
    const first = await add()
    expect(first).toMatchObject({ ok: true, created: true, carousel: { platform: 'tiktok', author: 'studio.notes', state: 'processing', slides: [] } })
    expect(await add(`${PHOTO}?lang=en`)).toMatchObject({ ok: true, created: false })
    expect(rows(`SELECT count(*) AS n FROM post`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT count(*) AS n FROM carousel_style_post`)).toEqual([{ n: 1 }])
    expect(started).toEqual([`${postId()}-1`])
  })

  it('shares one post across users, and never downloads a ready one again', async () => {
    await add()
    exec(`UPDATE post SET process_status = 'ready', media_type = 'carousel', caption = '6 rules'`)
    exec(`INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source) VALUES
      ('s2', '${postId()}', 'image', 1, 'posts/x/source/1-image.jpg', 'image/jpeg', 9, 'apify'),
      ('s1', '${postId()}', 'image', 0, 'posts/x/source/0-image.jpg', 'image/jpeg', 9, 'apify'),
      ('c0', '${postId()}', 'cover', 0, 'posts/x/source/0-cover.jpg', 'image/jpeg', 9, 'apify')`)
    expect(await add(PHOTO, eve, uuid(2))).toMatchObject({
      ok: true,
      created: true,
      carousel: { state: 'ready', caption: '6 rules', slides: [{ assetId: 's1' }, { assetId: 's2' }] },
    })
    expect(rows(`SELECT count(*) AS n FROM post`)).toEqual([{ n: 1 }])
    expect(started).toHaveLength(1)
  })

  it('says a video is not a carousel, with no download error', async () => {
    await add('https://www.tiktok.com/@chef.marco/video/7300000000000000002')
    exec(`UPDATE post SET process_status = 'transcribing', media_type = 'video'`)
    expect(await getStyle(dana, { styleId: S1 })).toMatchObject({ ok: true, style: { inspirationCarousels: [{ state: 'not_a_carousel', errorCode: null }] } })
  })

  it('refuses a link that is not one post, a style that is not the actor’s, and an 11th carousel', async () => {
    expect(await add('https://www.tiktok.com/@studio.notes')).toEqual({ ok: false, error: 'unsupported_url' })
    expect(await add(PHOTO, eve)).toEqual({ ok: false, error: 'not_found' })
    for (let n = 0; n < 10; n++) expect(await add(`https://www.tiktok.com/@a/photo/${n}`)).toMatchObject({ ok: true })
    expect(await add(PHOTO)).toEqual({ ok: false, error: 'too_many_carousels' })
    expect(rows(`SELECT count(*) AS n FROM carousel_style_post`)).toEqual([{ n: 10 }])
  })

  it('makes a style with only carousels no longer empty', async () => {
    await add()
    expect(await listStyles(dana, {})).toMatchObject({ ok: true, styles: [{ id: S1, isEmpty: false }] })
  })
})

describe('retry and remove', () => {
  it('downloads a failed post again under a new attempt, and leaves a ready one alone', async () => {
    await add()
    exec(`UPDATE post SET process_status = 'failed', process_error_code = 'post_unavailable'`)
    expect(await getStyle(dana, { styleId: S1 })).toMatchObject({ style: { inspirationCarousels: [{ state: 'failed', errorCode: 'post_unavailable' }] } })
    expect(await retryInspirationCarousel(dana, { styleId: S1, postId: postId() })).toMatchObject({ ok: true, carousel: { state: 'processing', errorCode: null } })
    exec(`UPDATE post SET process_status = 'ready', media_type = 'carousel'`)
    await retryInspirationCarousel(dana, { styleId: S1, postId: postId() })
    expect(started).toEqual([`${postId()}-1`, `${postId()}-2`])
    expect(await retryInspirationCarousel(eve, { styleId: S1, postId: postId() })).toEqual({ ok: false, error: 'not_found' })
  })

  it('unlinks the post but keeps it on the hub, idempotently', async () => {
    await add()
    expect(await removeInspirationCarousel(eve, { styleId: S1, postId: postId() })).toEqual({ ok: true })
    expect(rows(`SELECT count(*) AS n FROM carousel_style_post`)).toEqual([{ n: 1 }])
    expect(await removeInspirationCarousel(dana, { styleId: S1, postId: postId() })).toEqual({ ok: true })
    expect(await removeInspirationCarousel(dana, { styleId: S1, postId: postId() })).toEqual({ ok: true })
    expect(rows(`SELECT (SELECT count(*) FROM carousel_style_post) AS links, (SELECT count(*) FROM post) AS posts`)).toEqual([{ links: 0, posts: 1 }])
  })
})

describe('inspirationSlideKey', () => {
  it('serves a linked post’s slide to the style owner only', async () => {
    await add()
    exec(`INSERT INTO post_asset (id, post_id, role, ordinal, r2_key, content_type, size_bytes, source)
      VALUES ('s1', '${postId()}', 'image', 0, 'posts/x/source/0-image.jpg', 'image/jpeg', 9, 'apify')`)
    expect(await inspirationSlideKey(dana, { styleId: S1, assetId: 's1' })).toEqual({ ok: true, key: 'posts/x/source/0-image.jpg', contentType: 'image/jpeg' })
    expect(await inspirationSlideKey(eve, { styleId: S1, assetId: 's1' })).toEqual({ ok: false, error: 'not_found' })
    expect(await inspirationSlideKey(eve, { styleId: uuid(2), assetId: 's1' })).toEqual({ ok: false, error: 'not_found' })
  })
})
