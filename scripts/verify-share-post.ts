// Share's Post tab for verify:flow (docs/design/carousel-editor.md, "Export and download"), on the carousel the editor
// journey edited. The brand has the fake Instagram accounts, the fake Facebook Page and the fake TikTok accounts
// connected. Posts go to the fake Meta server, which fetches each slide from its signed URL, and to the fake TikTok,
// which pulls them as a photo post.
import type { Page } from 'playwright-core'
import { FAKE_AI_PORT } from './fake-ai.ts'
import { FAKE_INSTAGRAM_ACCOUNTS, FAKE_META_PORT, FAKE_META_POSTS, FAKE_PAGES } from './fake-meta.ts'
import { FAKE_TIKTOK_POSTS, fakeTiktokPostId } from './fake-tiktok.ts'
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
  const [{ id: danaId }] = d1Rows(`select id from social_account where platform = 'tiktok' and handle = 'dana.kim'`)
  const jobsWith = (caption: string) =>
    d1Rows(`select id, status, error_code as error, platform, social_account_id as accountId, permalink, caption, remote_id as remoteId from publish_job where caption like '${caption}%' order by rowid`)
  const mediaOf = (jobId: string) => d1Rows(`select ordinal, media_id as id from publish_job_media where job_id = '${jobId}' order by ordinal`).map((m) => String(m.id))

  const sheet = page.getByRole('dialog')
  const openPost = async () => {
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await sheet.getByRole('tab', { name: 'Post' }).click()
  }
  const viewLinkOf = async (row: ReturnType<typeof sheet.getByRole>) =>
    `${await row.getByRole('link', { name: 'View post ↗' }).getAttribute('href')} ${await row.getByRole('link', { name: 'View post ↗' }).getAttribute('target')}`
  const chips = sheet.getByRole('group', { name: 'Accounts' })
  const chip = (name: string | RegExp) => chips.getByRole('button', { name })
  const slideButtons = sheet.getByRole('list', { name: 'Slides in order' }).getByRole('button')
  const caption = sheet.getByLabel('Caption', { exact: true })
  const tab = (name: string) => sheet.getByRole('tablist', { name: 'Edit for' }).getByRole('tab', { name })

  await openPost()
  expectEqual(
    'Share has a Download | Post | Save as style tab list with Download first, the slides under it for both, and no size to change',
    `${await sheet.getByRole('tablist', { name: 'Share' }).getByRole('tab').allTextContents()} ${await sheet.getByRole('tab', { name: 'Post' }).getAttribute('aria-selected')} ${await slideButtons.count()} ${await sheet.getByRole('combobox').count()}`,
    `Download,Post,Save as style true ${n} 0`,
  )
  await sheet.getByRole('tab', { name: 'Download' }).focus()
  await page.keyboard.press('ArrowRight')
  expectEqual('the arrow keys move between the tabs', `${await sheet.getByRole('tab', { name: 'Post' }).getAttribute('aria-selected')} ${await sheet.getByRole('tab', { name: 'Post' }).evaluate((t) => t === document.activeElement)}`, 'true true')

  // Every connected account is a chip. Instagram's @dana.studio, the Page and TikTok's @dana.kim take the carousel; the
  // others say why they can't.
  await chip(/dana\.studio/).waitFor()
  const state = async (name: string | RegExp) => `${await chip(name).getAttribute('aria-pressed')}/${await chip(name).isDisabled() ? 'off' : 'on'}`
  const lines = async () => (await sheet.locator('[id^="reason-"]').allTextContents()).map((t) => t.trim()).sort().join(' | ')
  const tiktoks = d1Rows(`select handle from social_account where platform = 'tiktok' order by handle`).map((a) => String(a.handle))
  expectEqual(
    'one chip per connected account: @dana.studio, the Page and @dana.kim are picked; @dana.makes and @dana.cooks lack posting',
    JSON.stringify([
      await state(/dana\.studio/),
      await state(/dana\.makes/),
      await state(/Dana's Bakery/),
      ...(await Promise.all(tiktoks.map((handle) => state(new RegExp(`@${handle.replace('.', '\\.')}`))))),
      await chips.getByRole('button').count(),
    ]),
    JSON.stringify(['true/on', 'false/off', 'true/on', ...tiktoks.map((handle) => (handle === 'dana.kim' ? 'true/on' : 'false/off')), 3 + tiktoks.length]),
  )
  expectEqual(
    'each reason sits under the chips: Reconnect where posting was not allowed',
    await lines(),
    [`@dana.cooks · Reconnect and allow posting Reconnect`, `@dana.makes · Reconnect and allow posting Reconnect`].join(' | '),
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
  const notice = sheet.getByRole('note')
  const noticeText = await notice.textContent()
  await shots(page, 'share-post-compose')
  await chip(/dana\.studio/).click()
  const withoutInstagram = await notice.count()
  await chip(/dana\.studio/).click()
  await notice.getByRole('button', { name: 'Download instead' }).click()
  const onDownload = await sheet.getByRole('tab', { name: 'Download' }).getAttribute('aria-selected')
  await sheet.getByRole('tab', { name: 'Post' }).click()
  expectEqual(
    'an Instagram carousel says it posts without music, only while an Instagram account is picked, and Download instead opens the Download tab',
    `${noticeText?.startsWith('Posting to Instagram without music')} ${withoutInstagram} ${await notice.count()} ${onDownload} ${(await chip(/dana\.studio/).textContent())?.includes('carousel · no music')}`,
    'true 0 1 true true',
  )

  await sheet.getByRole('button', { name: 'Select none' }).click()
  expectEqual('with no slide picked Post waits for one', await sheet.getByRole('button', { name: 'Pick a slide' }).isDisabled(), true)
  // Slides 1 and 3 of the pick, the middle ones out, so the order in the post shows.
  const picks = [0, 2, ...Array.from({ length: Math.max(0, n - 3) }, (_, i) => i + 3)].filter((i) => i < n)
  for (let i = 0; i < n; i++) {
    const on = (await slideButtons.nth(i).getAttribute('aria-pressed')) === 'true'
    if (on !== picks.includes(i)) await slideButtons.nth(i).click()
  }
  await chip(/dana\.makes/).waitFor()
  // Draft with Glendy fills the shared caption (and an account's own caption) through fake-ai without leaving the Post tab.
  const aiRequestsBefore = ((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as { kind?: string }[]).filter((r) => r.kind === 'caption').length
  await sheet.getByRole('button', { name: /Draft with glendy/i }).click()
  await until('Glendy to draft the shared caption', async () => ((await caption.inputValue()).trim().length > 0 ? true : null))
  const draftedShared = await caption.inputValue()
  expectEqual(
    'Draft with Glendy fills the shared caption within the 2200 limit, switches the button to Redraft, and calls fake-ai',
    `${draftedShared.length > 0 && draftedShared.length <= 2200} ${await sheet.getByRole('button', { name: 'Redraft' }).count()} ${((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as { kind?: string }[]).filter((r) => r.kind === 'caption').length - aiRequestsBefore}`,
    'true 1 1',
  )
  await caption.fill('Carousel from the Share sheet')
  // TikTok's guidelines: the creator's nickname, a privacy level with no default, Comment off until ticked (no Duet or
  // Stitch on photos), the disclosure switch and the consent line. Post waits for the privacy level.
  // Each picked account has its tab: the Page gets its own caption, and @dana.kim's tab holds its TikTok settings.
  await tab("Dana's Bakery").click()
  await sheet.getByRole('button', { name: /Draft with glendy/i }).click()
  await until("Glendy to draft Dana's Bakery caption", async () => ((await sheet.getByLabel("Caption for Dana's Bakery").inputValue()).includes('Facebook') ? true : null))
  expectEqual(
    "an account tab's Draft with Glendy writes a platform-specific override",
    `${(await sheet.getByLabel("Caption for Dana's Bakery").inputValue()).includes('Facebook')} ${await sheet.getByRole('button', { name: 'Use shared' }).count()}`,
    'true 1',
  )
  await sheet.getByLabel("Caption for Dana's Bakery").fill('Carousel from the Share sheet, for the Page')
  await tab('@dana.kim').click()
  const tiktokForm = sheet.getByRole('region', { name: 'TikTok settings' })
  await tiktokForm.getByText('Posting to TikTok as').waitFor()
  const postButton = sheet.getByRole('button', { name: 'Post to 3 accounts' })
  expectEqual(
    'with @dana.kim picked the Post tab shows its TikTok settings, and Post to 3 accounts waits for a privacy level',
    JSON.stringify([
      (await tiktokForm.getByText('Posting to TikTok as').textContent())?.trim(),
      await tiktokForm.getByRole('combobox', { name: /^Who can view this photo/ }).textContent(),
      await tiktokForm.getByLabel('Comment').isChecked(),
      await tiktokForm.getByLabel('Duet').count(),
      await tiktokForm.getByLabel('Add recommended music').isChecked(),
      await tiktokForm.getByRole('switch', { name: 'Disclose photo content' }).isChecked(),
      (await sheet.getByText("By posting, you agree to TikTok's").textContent())?.trim(),
      await postButton.isDisabled(),
    ]),
    JSON.stringify([
      'Posting to TikTok as Dana Kim (@dana.kim)',
      'Choose who can view',
      false,
      0,
      true,
      false,
      "By posting, you agree to TikTok's Music Usage Confirmation.",
      true,
    ]),
  )
  await tiktokForm.getByLabel('Photo title').fill('First light')
  await pickOption(tiktokForm, 'Who can view this photo', 'Everyone')
  await tiktokForm.getByLabel('Comment').check()
  await tab('All').click()
  expectEqual(
    'All counts the shared caption against the tightest limit, says one account has its own, and Post counts the accounts once TikTok has its privacy level',
    `${await sheet.getByText(`${'Carousel from the Share sheet'.length} / 2200`).count()} ${await sheet.getByText('1 customized').count()} ${await postButton.isEnabled()}`,
    '1 1 true',
  )
  await shots(page, 'share-post-caption')

  // Post: one call saves a preparing job each for Instagram, the Page and TikTok while the server draws the slides. The
  // dialog closes at once: the server owns the post, so the jobs still end published.
  const exportsBefore = d1Rows(`select id from carousel_export where carousel_id = '${carouselId}'`).map((e) => String(e.id))
  await postButton.click()
  await sheet.getByRole('heading', { name: 'Posting…' }).waitFor()
  await sheet.getByText('Exporting carousel').first().waitFor()
  expectEqual('right after Post the dialog shows one row per account, "Exporting carousel", and its × to close', `${await sheet.getByRole('listitem').count()} ${await sheet.getByRole('button', { name: 'Close' }).count()}`, '3 1')
  await shots(page, 'share-post-posting')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await until('the dialog to close', async () => ((await sheet.count()) === 0 ? true : null))
  const saved = await until('the Post call to save one job per account', () => {
    const now = jobsWith('Carousel from the Share sheet')
    return now.length === 3 ? now : null
  })
  const drawing = d1Rows(`select id, status from carousel_export where carousel_id = '${carouselId}' order by rowid desc limit 1`)[0]
  expectEqual(
    'with the dialog closed, the jobs wait as preparing on a new export of the saved revision that is still drawing',
    `${saved.map((j) => j.status).join()} ${exportsBefore.includes(String(drawing.id))} ${drawing.status}`,
    'preparing,preparing,preparing false rendering',
  )
  // Share again shows the posts still going, in the same rows, until they are live.
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await sheet.getByRole('heading', { name: 'Posting…' }).waitFor()
  expectEqual(
    'Share opened again follows the posts still going: one row per account and no tabs',
    `${await sheet.getByRole('listitem').count()} ${await sheet.getByRole('tablist').count()}`,
    '3 0',
  )
  await shots(page, 'share-post-reopened')
  await sheet.getByRole('heading', { name: /^Your (first )?carousel is live$/ }).waitFor({ timeout: 120_000 })
  const postedRow = sheet.getByRole('listitem').filter({ hasText: `@${studio.username}` })
  const pageRow = sheet.getByRole('listitem').filter({ hasText: bakery.name })
  const tiktokRow = sheet.getByRole('listitem').filter({ hasText: '@dana.kim' })
  await postedRow.getByRole('status').filter({ hasText: 'Posted' }).waitFor()
  await pageRow.getByRole('status').filter({ hasText: 'Posted' }).waitFor()
  const jobs = jobsWith('Carousel from the Share sheet')
  const job = jobs.find((j) => j.platform === 'instagram')!
  const pageJob = jobs.find((j) => j.platform === 'facebook')!
  const tiktokJob = jobs.find((j) => j.platform === 'tiktok')!
  const tiktokLink = `https://www.tiktok.com/@dana.kim/photo/${fakeTiktokPostId(String(tiktokJob.remoteId))}`
  expectEqual(
    "TikTok's row says Posted with the note its guidelines require, and View post ↗ to the photo post",
    `${await tiktokRow.getByRole('status').textContent()} | ${await viewLinkOf(tiktokRow)}`,
    `Posted · photo post. It can take a few minutes to show on your profile. | ${tiktokLink} _blank`,
  )
  const posted = (kind: string) => FAKE_META_POSTS.find((p) => p.kind === kind && p.caption?.startsWith('Carousel from the Share sheet'))!
  const carousel = posted('instagram_carousel')
  const pagePost = posted('page_photos')
  expectEqual(
    'each row says Posted with View post ↗ to its permalink: the Instagram carousel and the Facebook post',
    `${await viewLinkOf(postedRow)} | ${await viewLinkOf(pageRow)}`,
    `${carousel.permalink} _blank | https://www.facebook.com/${pagePost.id} _blank`,
  )
  expectEqual("Instagram's row says the carousel went out without music", await postedRow.getByRole('status').textContent(), 'Posted · carousel · no music')
  await shots(page, 'share-post-done')
  const [exported] = d1Rows(`select id, revision from carousel_export where carousel_id = '${carouselId}' and status = 'ready' order by rowid desc limit 1`)
  const published = (j: typeof job) => ({ ...j, id: undefined, remoteId: undefined })
  expectEqual(
    'D1 has one published job per account with its caption, the Page its own, and its permalink',
    JSON.stringify([jobs.length, published(job), published(pageJob), published(tiktokJob)]),
    JSON.stringify([
      3,
      { status: 'published', error: null, platform: 'instagram', accountId: studioId, permalink: carousel.permalink, caption: 'Carousel from the Share sheet' },
      { status: 'published', error: null, platform: 'facebook', accountId: bakeryId, permalink: `https://www.facebook.com/${pagePost.id}`, caption: 'Carousel from the Share sheet, for the Page' },
      { status: 'published', error: null, platform: 'tiktok', accountId: danaId, permalink: tiktokLink, caption: 'Carousel from the Share sheet' },
    ]),
  )
  const pickedMedia = picks.map((i) => `${String(exported.id)}-${i}`)
  expectEqual(
    'every job posts the picked slides of the latest export, in order, as media',
    JSON.stringify([mediaOf(String(job.id)), mediaOf(String(pageJob.id)), mediaOf(String(tiktokJob.id))]),
    JSON.stringify([pickedMedia, pickedMedia, pickedMedia]),
  )
  expectEqual(
    'every job links to the export the Share dialog made, and through it to this carousel',
    JSON.stringify(d1Rows(`select j.carousel_export_id as exportId, e.carousel_id as carouselId from publish_job j join carousel_export e on e.id = j.carousel_export_id where j.id in (${jobs.map((j) => `'${String(j.id)}'`).join(',')})`)),
    JSON.stringify(jobs.map(() => ({ exportId: exported.id, carouselId }))),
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
    'the fake Meta saw one Facebook post of those slides in order, each uploaded unpublished from its signed URL with the exported JPEG, and the Page\'s own caption',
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
      caption: 'Carousel from the Share sheet, for the Page',
      paths: pickedMedia.map((m) => `/api/media/${m}/file`),
      signed: true,
      same: picks.map(() => true),
    }),
  )
  const photoPost = FAKE_TIKTOK_POSTS.find((p) => p.publishId === tiktokJob.remoteId)!
  expectEqual(
    'the fake TikTok saw one photo post of those slides in order, each pulled from its signed URL with the exported JPEG, the caption as its description and the chosen settings',
    JSON.stringify({
      account: photoPost.account,
      postInfo: photoPost.postInfo,
      paths: photoPost.media?.map((p) => new URL(p.url).pathname),
      signed: photoPost.media?.every((p) => new URL(p.url).searchParams.has('sig')),
      types: [...new Set(photoPost.media?.map((p) => p.contentType))],
      same: photoPost.media?.map((p, k) => Buffer.compare(p.bytes, r2Object(String(exportKeys[picks[k]].key))) === 0),
    }),
    JSON.stringify({
      account: 'dana',
      postInfo: {
        title: 'First light',
        description: 'Carousel from the Share sheet',
        privacy_level: 'PUBLIC_TO_EVERYONE',
        disable_comment: false,
        auto_add_music: true,
        brand_content_toggle: false,
        brand_organic_toggle: false,
      },
      paths: pickedMedia.map((m) => `/api/media/${m}/file`),
      signed: true,
      types: ['image/jpeg'],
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
  await chip(/dana\.kim/).click()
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
  await chip(/dana\.kim/).click()
  await sheet.getByRole('button', { name: 'Post to Instagram' }).click()
  await sheet.getByRole('heading', { name: "1 post didn't go out" }).waitFor({ timeout: 120_000 })
  await sheet.getByRole('button', { name: 'Download instead' }).click()
  expectEqual(
    'Download instead shows the Download tab with the pick, and the Post tab still has its caption and accounts',
    `${await sheet.getByRole('tab', { name: 'Download' }).getAttribute('aria-selected')} ${await sheet.getByRole('button', { name: /^Download/ }).count()} ${await sheet.getByRole('tab', { name: 'Post' }).click().then(() => caption.inputValue())} ${await state(/dana\.studio/)} ${await state(/Dana's Bakery/)} ${await state(/dana\.kim/)}`,
    'true 1 Third try true/on false/on false/on',
  )
  await sheet.getByRole('button', { name: 'Close' }).click()

  // 9:16 from the header's shape control: Instagram can't take it, and its reason says where the shape changes; the Page
  // takes any shape. 16:9 and 4:5 open Instagram again.
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()
  const aspectInD1 = () => docNow().aspect
  await pickOption(page, 'Slide shape', '9:16')
  await until('the shape to save as 9:16', async () => (aspectInD1() === '9:16' ? true : null))
  await openPost()
  await chip(/dana\.studio/).waitFor()
  expectEqual(
    'at 9:16 Instagram is disabled with its reason, and the Page and TikTok still take the carousel',
    `${await state(/dana\.studio/)} ${((await sheet.locator('[id^="reason-"]').filter({ hasText: '@dana.studio' }).textContent()) ?? '').trim()} ${await state(/Dana's Bakery/)} ${await state(/dana\.kim/)} ${await sheet.getByRole('button', { name: 'Post to 2 accounts' }).count()}`,
    "false/off @dana.studio · Instagram carousels can't be 9:16. Change the shape at the top of the editor. true/on true/on 1",
  )
  await shots(page, 'share-post-aspect')
  await page.keyboard.press('Escape')
  await until('the dialog to close', async () => ((await sheet.count()) === 0 ? true : null))
  await pickOption(page, 'Slide shape', '16:9')
  await until('the shape to save as 16:9', async () => (aspectInD1() === '16:9' ? true : null))
  await openPost()
  await sheet.getByRole('button', { name: 'Post to 3 accounts' }).waitFor()
  expectEqual('at 16:9 Instagram is enabled and picked again', `${aspectInD1()} ${await state(/dana\.studio/)}`, '16:9 true/on')
  await page.keyboard.press('Escape')
  await until('the dialog to close', async () => ((await sheet.count()) === 0 ? true : null))
  await pickOption(page, 'Slide shape', '4:5')
  await until('the shape to save as 4:5', async () => (aspectInD1() === '4:5' ? true : null))
  await openPost()
  await sheet.getByRole('button', { name: 'Post to 3 accounts' }).waitFor()
  expectEqual('back at 4:5 Instagram is enabled and picked again', `${aspectInD1()} ${await state(/dana\.studio/)}`, '4:5 true/on')
  await sheet.getByRole('button', { name: 'Close' }).click()
  // The shape changes took three revisions; Undo three times puts the document back exactly, for the blocks after this one.
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await until('Undo to put the document back', async () => (String(row().doc) === before ? true : null))
  ok('Undo three times puts the carousel back as it was before Share')

  // Download only: the new revision's export draws and ends ready, and no job waits on it or starts from it.
  const jobCount = () => Number(d1Rows(`select count(*) as n from publish_job`)[0].n)
  const jobsBefore = jobCount()
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await sheet.getByRole('button', { name: /^Download \d+ slides/ }).click()
  await sheet.getByRole('heading', { name: /carousel is ready$/ }).waitFor({ timeout: 120_000 })
  const downloaded = d1Rows(`select id, revision, status from carousel_export where carousel_id = '${carouselId}' order by rowid desc limit 1`)[0]
  expectEqual(
    'a Download-only export of the new revision ends ready and starts no publish job',
    `${Number(downloaded.revision) === Number(row().revision)} ${downloaded.status} ${d1Rows(`select count(*) as n from publish_job where carousel_export_id = '${String(downloaded.id)}'`)[0].n} ${jobCount() - jobsBefore}`,
    'true ready 0 0',
  )
  await sheet.getByRole('button', { name: 'Close' }).click()
}
