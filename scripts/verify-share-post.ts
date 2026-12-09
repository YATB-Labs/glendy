// Share's Post tab for verify:flow (docs/design/carousel-editor.md, "Export and download"), on the carousel the editor
// journey edited. The brand has the fake Instagram accounts, the fake Facebook Page and the fake TikTok account
// connected, and posts go to the fake Meta server, which fetches each slide from its signed URL.
import type { Page } from 'playwright-core'
import { FAKE_INSTAGRAM_ACCOUNTS, FAKE_META_PORT, FAKE_META_POSTS, FAKE_PAGES } from './fake-meta.ts'
import { type Doc, d1Rows, expectEqual, ok, pickOption, r2Object, shots, until } from './verify-harness.ts'

type Ids = { page: Page; base: string; conversionId: string; carouselId: string }

const fakeMeta = (path: string) => fetch(`http://localhost:${FAKE_META_PORT}${path}`, { method: 'POST' })

export async function verifySharePost({ page, base, conversionId, carouselId }: Ids) {
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()

  const row = () => d1Rows(`select revision, doc, title, brand_id as brandId from carousel where id = '${carouselId}'`)[0]
  const docNow = () => JSON.parse(String(row().doc)) as Doc
  const before = String(row().doc)
  const original = docNow()
  const n = original.slides.length
  const studio = FAKE_INSTAGRAM_ACCOUNTS.studio
  const bakery = FAKE_PAGES.bakery
  const [{ id: studioId }] = d1Rows(`select id from social_account where platform = 'instagram' and platform_account_id = '${studio.id}'`)
  const [{ id: bakeryId }] = d1Rows(`select id from social_account where platform = 'facebook' and platform_account_id = '${bakery.id}'`)
  const jobsWith = (caption: string) =>
    d1Rows(`select id, status, error_code as error, platform, social_account_id as accountId, permalink, caption from publish_job where caption = '${caption}' order by rowid`)
  const mediaOf = (jobId: string) => d1Rows(`select ordinal, media_id as id from publish_job_media where job_id = '${jobId}' order by ordinal`).map((m) => String(m.id))

  const sheet = page.getByRole('dialog')
  const openPost = async () => {
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await sheet.getByRole('tab', { name: 'Post' }).click()
  }
  const chips = sheet.getByRole('group', { name: 'Accounts' })
  const chip = (name: string | RegExp) => chips.getByRole('button', { name })
  const slideButtons = sheet.getByRole('list', { name: 'Slides in order' }).getByRole('button')
  const caption = sheet.getByLabel('Caption')

  await openPost()
  expectEqual(
    'Share has a Download | Post tab list with Download first, the slides under it for both, and no size to change',
    `${await sheet.getByRole('tablist', { name: 'Share' }).getByRole('tab').allTextContents()} ${await sheet.getByRole('tab', { name: 'Post' }).getAttribute('aria-selected')} ${await slideButtons.count()} ${await sheet.getByRole('combobox').count()}`,
    `Download,Post true ${n} 0`,
  )
  await sheet.getByRole('tab', { name: 'Download' }).focus()
  await page.keyboard.press('ArrowRight')
  expectEqual('the arrow keys move between the tabs', `${await sheet.getByRole('tab', { name: 'Post' }).getAttribute('aria-selected')} ${await sheet.getByRole('tab', { name: 'Post' }).evaluate((t) => t === document.activeElement)}`, 'true true')

  // Every connected account is a chip. Instagram's @dana.studio and the Page take the carousel; the others say why they can't.
  await chip(/dana\.studio/).waitFor()
  const state = async (name: string | RegExp) => `${await chip(name).getAttribute('aria-pressed')}/${await chip(name).isDisabled() ? 'off' : 'on'}`
  const lines = async () => (await sheet.locator('[id^="reason-"]').allTextContents()).map((t) => t.trim()).sort().join(' | ')
  const tiktoks = d1Rows(`select handle from social_account where platform = 'tiktok' order by handle`).map((a) => String(a.handle))
  expectEqual(
    'one chip per connected account: @dana.studio and the Page are picked; @dana.makes and @dana.cooks lack posting, @dana.kim takes no carousel',
    JSON.stringify([
      await state(/dana\.studio/),
      await state(/dana\.makes/),
      await state(/Dana's Bakery/),
      ...(await Promise.all(tiktoks.map((handle) => state(new RegExp(`@${handle.replace('.', '\\.')}`))))),
      await chips.getByRole('button').count(),
    ]),
    JSON.stringify(['true/on', 'false/off', 'true/on', ...tiktoks.map(() => 'false/off'), 3 + tiktoks.length]),
  )
  expectEqual(
    'each reason sits under the chips: Reconnect where posting was not allowed, "Can\'t post carousels yet" for @dana.kim',
    await lines(),
    [
      `@dana.cooks · Reconnect and allow posting Reconnect`,
      `@dana.kim · Can't post carousels yet`,
      `@dana.makes · Reconnect and allow posting Reconnect`,
    ].join(' | '),
  )
  const reconnects = async (handle: string) =>
    (await sheet.getByRole('listitem').filter({ hasText: `@${handle}` }).getByRole('link', { name: 'Reconnect' }).getAttribute('href')) ?? ''
  const [makes, cooks] = [await reconnects('dana.makes'), await reconnects('dana.cooks')]
  expectEqual(
    'Reconnect leads to Meta with posting asked for, and for TikTok to its consent or to Accounts on Posts',
    `${makes.startsWith('/api/auth/instagram?')} ${makes.includes('feature=publish')} ${cooks.startsWith('/api/auth/tiktok?') || cooks === '/posts'}`,
    'true true true',
  )
  expectEqual('+ Connect leads to Accounts on Posts', await sheet.getByRole('link', { name: '+ Connect' }).getAttribute('href'), '/posts')
  await shots(page, 'share-post-compose')

  await sheet.getByRole('button', { name: 'Select none' }).click()
  expectEqual('with no slide picked Post waits for one', await sheet.getByRole('button', { name: 'Pick a slide' }).isDisabled(), true)
  // Slides 1 and 3 of the pick, the middle ones out, so the order in the post shows.
  const picks = [0, 2, ...Array.from({ length: Math.max(0, n - 3) }, (_, i) => i + 3)].filter((i) => i < n)
  for (let i = 0; i < n; i++) {
    const on = (await slideButtons.nth(i).getAttribute('aria-pressed')) === 'true'
    if (on !== picks.includes(i)) await slideButtons.nth(i).click()
  }
  await chip(/dana\.makes/).waitFor()
  await caption.fill('Carousel from the Share sheet')
  expectEqual(
    'the caption counts as it is typed, and the Post button counts the accounts',
    `${await sheet.getByText(`${'Carousel from the Share sheet'.length} / 2200`).count()} ${await sheet.getByRole('button', { name: 'Post to 2 accounts' }).isEnabled()}`,
    '1 true',
  )
  await shots(page, 'share-post-caption')

  // Post: the saved revision is exported, the picked slides become media, Instagram and the Page get one job each.
  await sheet.getByRole('button', { name: 'Post to 2 accounts' }).click()
  await sheet.getByRole('heading', { name: 'Posting…' }).waitFor()
  await sheet.getByText('Drawing slides').first().waitFor()
  expectEqual('while the slides draw the dialog shows one row per account, "Drawing slides", and its × to close', `${await sheet.getByRole('listitem').count()} ${await sheet.getByRole('button', { name: 'Close' }).count()}`, '2 1')
  await shots(page, 'share-post-posting')
  await sheet.getByRole('heading', { name: /^Your (first )?carousel is live$/ }).waitFor({ timeout: 120_000 })
  const postedRow = sheet.getByRole('listitem').filter({ hasText: `@${studio.username}` })
  const pageRow = sheet.getByRole('listitem').filter({ hasText: bakery.name })
  await postedRow.getByRole('status').filter({ hasText: 'Posted' }).waitFor()
  await pageRow.getByRole('status').filter({ hasText: 'Posted' }).waitFor()
  const jobs = jobsWith('Carousel from the Share sheet')
  const job = jobs.find((j) => j.platform === 'instagram')!
  const pageJob = jobs.find((j) => j.platform === 'facebook')!
  const posted = (kind: string) => FAKE_META_POSTS.find((p) => p.kind === kind && p.caption === 'Carousel from the Share sheet')!
  const carousel = posted('instagram_carousel')
  const pagePost = posted('page_photos')
  const viewLink = async (row: typeof postedRow) =>
    `${await row.getByRole('link', { name: 'View post ↗' }).getAttribute('href')} ${await row.getByRole('link', { name: 'View post ↗' }).getAttribute('target')}`
  expectEqual(
    'each row says Posted with View post ↗ to its permalink: the Instagram carousel and the Facebook post',
    `${await viewLink(postedRow)} | ${await viewLink(pageRow)}`,
    `${carousel.permalink} _blank | https://www.facebook.com/${pagePost.id} _blank`,
  )
  await shots(page, 'share-post-done')
  const [exported] = d1Rows(`select id, revision from carousel_export where carousel_id = '${carouselId}' and status = 'ready' order by rowid desc limit 1`)
  const published = (j: typeof job) => ({ ...j, id: undefined })
  expectEqual(
    'D1 has one published job per account with the caption, and its permalink',
    JSON.stringify([jobs.length, published(job), published(pageJob)]),
    JSON.stringify([
      2,
      { status: 'published', error: null, platform: 'instagram', accountId: studioId, permalink: carousel.permalink, caption: 'Carousel from the Share sheet' },
      { status: 'published', error: null, platform: 'facebook', accountId: bakeryId, permalink: `https://www.facebook.com/${pagePost.id}`, caption: 'Carousel from the Share sheet' },
    ]),
  )
  const pickedMedia = picks.map((i) => `${String(exported.id)}-${i}`)
  expectEqual(
    'both jobs post the picked slides of the latest export, in order, as media',
    JSON.stringify([mediaOf(String(job.id)), mediaOf(String(pageJob.id))]),
    JSON.stringify([pickedMedia, pickedMedia]),
  )
  expectEqual('the export is of the saved revision', Number(exported.revision), Number(row().revision))
  const files = d1Rows(`select kind, status, content_type as type, file_name as name from media where id in (${pickedMedia.map((m) => `'${m}'`).join(',')}) order by id`)
  const base1 = String(row().title).replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'carousel'
  expectEqual(
    'each slide is a ready JPEG named after the carousel and its number',
    JSON.stringify(files.map((f) => `${f.kind} ${f.status} ${f.type} ${f.name}`).sort()),
    JSON.stringify(picks.map((i) => `image ready image/jpeg ${base1}-${String(i + 1).padStart(2, '0')}.jpg`).sort()),
  )
  const exportKeys = d1Rows(`select ordinal, r2_key as key from carousel_export_image where export_id = '${String(exported.id)}' order by ordinal`)
  expectEqual(
    'the fake Meta saw a CAROUSEL of those slides in order, each fetched from its signed URL with the exported JPEG, and the caption',
    JSON.stringify({
      kind: carousel.kind,
      account: carousel.accountId,
      caption: carousel.caption,
      paths: carousel.items?.map((i) => new URL(i.url).pathname),
      signed: carousel.items?.every((i) => new URL(i.url).searchParams.has('sig')),
      same: carousel.items?.map((item, k) => Buffer.compare(item.bytes, r2Object(String(exportKeys[picks[k]].key))) === 0),
    }),
    JSON.stringify({
      kind: 'instagram_carousel',
      account: studio.id,
      caption: 'Carousel from the Share sheet',
      paths: pickedMedia.map((m) => `/api/media/${m}/file`),
      signed: true,
      same: picks.map(() => true),
    }),
  )
  expectEqual(
    'the fake Meta saw one Facebook post of those slides in order, each uploaded unpublished from its signed URL with the exported JPEG, and the caption',
    JSON.stringify({
      kind: pagePost.kind,
      account: pagePost.accountId,
      caption: pagePost.caption,
      paths: pagePost.items?.map((i) => new URL(i.url).pathname),
      signed: pagePost.items?.every((i) => new URL(i.url).searchParams.has('sig')),
      same: pagePost.items?.map((item, k) => Buffer.compare(item.bytes, r2Object(String(exportKeys[picks[k]].key))) === 0),
    }),
    JSON.stringify({
      kind: 'page_photos',
      account: bakery.id,
      caption: 'Carousel from the Share sheet',
      paths: pickedMedia.map((m) => `/api/media/${m}/file`),
      signed: true,
      same: picks.map(() => true),
    }),
  )
  await sheet.getByRole('button', { name: 'Close' }).click()
  await until('the dialog to close', async () => ((await sheet.count()) === 0 ? true : null))

  // A post Instagram refuses: the row says so with Try again, which makes a new job from the same slides for that account only.
  await fakeMeta('/__fake/instagram/fail-carousel')
  await openPost()
  await caption.fill('Second try')
  await chip(/Dana's Bakery/).click()
  await sheet.getByRole('button', { name: 'Post to Instagram' }).click()
  await sheet.getByRole('heading', { name: "1 post didn't go out" }).waitFor({ timeout: 120_000 })
  const failedRow = sheet.getByRole('listitem').filter({ hasText: `@${studio.username}` })
  const [failed] = jobsWith('Second try')
  expectEqual(
    'a refused post ends failed: the row gives the platform_rejected copy with Try again and the sheet offers Download instead',
    `${await failedRow.getByRole('status').textContent()} ${await failedRow.getByRole('button', { name: 'Try again' }).count()} ${await sheet.getByRole('button', { name: 'Download instead' }).count()} ${failed.status} ${failed.error}`,
    'The platform turned this post down. 1 1 failed platform_rejected',
  )
  await shots(page, 'share-post-error')
  await failedRow.getByRole('button', { name: 'Try again' }).click()
  await sheet.getByRole('heading', { name: /^Your (first )?carousel is live$/ }).waitFor({ timeout: 120_000 })
  const second = jobsWith('Second try')
  expectEqual(
    'Try again is a new job from the same slides: the failed one stays, the new one is published with its permalink on the row',
    JSON.stringify([second.map((j) => j.status), second[1].id !== failed.id, JSON.stringify(mediaOf(String(second[1].id))) === JSON.stringify(mediaOf(String(failed.id))), await failedRow.getByRole('link', { name: 'View post ↗' }).getAttribute('href') === second[1].permalink]),
    JSON.stringify([['failed', 'published'], true, true, true]),
  )
  await sheet.getByRole('button', { name: 'Close' }).click()

  // Download instead: back to the Download tab, with the Post tab's choices kept.
  await fakeMeta('/__fake/instagram/fail-carousel')
  await openPost()
  await caption.fill('Third try')
  await chip(/Dana's Bakery/).click()
  await sheet.getByRole('button', { name: 'Post to Instagram' }).click()
  await sheet.getByRole('heading', { name: "1 post didn't go out" }).waitFor({ timeout: 120_000 })
  await sheet.getByRole('button', { name: 'Download instead' }).click()
  expectEqual(
    'Download instead shows the Download tab with the pick, and the Post tab still has its caption and accounts',
    `${await sheet.getByRole('tab', { name: 'Download' }).getAttribute('aria-selected')} ${await sheet.getByRole('button', { name: /^Download/ }).count()} ${await sheet.getByRole('tab', { name: 'Post' }).click().then(() => caption.inputValue())} ${await state(/dana\.studio/)} ${await state(/Dana's Bakery/)}`,
    'true 1 Third try true/on false/on',
  )
  await sheet.getByRole('button', { name: 'Close' }).click()

  // Recent posts on /publish says what a carousel is.
  await page.goto(`${base}/publish`)
  await page.getByText(`Carousel · ${picks.length} slides · Carousel from the Share sheet`).first().waitFor()
  ok(`Recent posts on /publish says "Carousel · ${picks.length} slides" for the post`)

  // 9:16 from the header's shape control: Instagram can't take it, and its reason says where the shape changes; the Page
  // takes any shape. 4:5 opens Instagram again.
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()
  const aspectInD1 = () => docNow().aspect
  await pickOption(page, 'Slide shape', '9:16')
  await until('the shape to save as 9:16', async () => (aspectInD1() === '9:16' ? true : null))
  await openPost()
  await chip(/dana\.studio/).waitFor()
  expectEqual(
    'at 9:16 Instagram is disabled with its reason, and the Page still takes the carousel',
    `${await state(/dana\.studio/)} ${((await sheet.locator('[id^="reason-"]').filter({ hasText: '@dana.studio' }).textContent()) ?? '').trim()} ${await state(/Dana's Bakery/)} ${await sheet.getByRole('button', { name: 'Post to Facebook' }).isEnabled()}`,
    "false/off @dana.studio · Instagram carousels can't be 9:16. Change the shape at the top of the editor. true/on true",
  )
  await shots(page, 'share-post-aspect')
  await page.keyboard.press('Escape')
  await until('the dialog to close', async () => ((await sheet.count()) === 0 ? true : null))
  await pickOption(page, 'Slide shape', '4:5')
  await until('the shape to save as 4:5', async () => (aspectInD1() === '4:5' ? true : null))
  await openPost()
  await sheet.getByRole('button', { name: 'Post to 2 accounts' }).waitFor()
  expectEqual('back at 4:5 Instagram is enabled and picked again', `${aspectInD1()} ${await state(/dana\.studio/)}`, '4:5 true/on')
  await sheet.getByRole('button', { name: 'Close' }).click()
  // The shape change took two revisions; Undo twice puts the document back exactly, for the blocks after this one.
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await until('Undo to put the document back', async () => (String(row().doc) === before ? true : null))
  ok('Undo twice puts the carousel back as it was before Share')
}
