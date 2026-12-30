// The composer (New post on /calendar) for verify:flow: uploading photos and videos, what each account gets, greyed
// accounts that keep their pick, per-account captions and TikTok settings, reorder and the shape crop, then posting to
// the fake TikTok and Meta servers and seeing the post in the calendar. The brand has the fake Instagram accounts, the
// fake Facebook Page and the fake TikTok accounts connected, and no post yet.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright-core'
import { FAKE_META_POSTS } from './fake-meta.ts'
import { FAKE_TIKTOK_POSTS, fakeTiktokPostId } from './fake-tiktok.ts'
import { FAKE_YOUTUBE_PORT, type FakeYoutubeVideo } from './fake-youtube.ts'
import { d1Rows, expectEqual, hydrated, ok, pickOption, r2Object, until } from './verify-harness.ts'
import { unmirrored } from './verify-mirror.ts'

type File = { name: string; mimeType: string; buffer: Buffer }
type Args = { page: Page; base: string; thisBrand: string; png: Buffer; video: Buffer; longVideo: () => Buffer }

/** The composer at 1280 on a screen tall enough to hold it, and on a 390x844 phone. A full-page capture would cut the
 *  dialog at the first screen, since the dialog scrolls inside a fixed backdrop. */
async function shots(page: Page, name: string) {
  const dir = process.env.VERIFY_SHOTS
  if (!dir) return
  const size = page.viewportSize()!
  for (const [width, height, file] of [[1280, 1400, name], [390, 844, `${name}-390`]] as const) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${dir}/${file}.png` })
  }
  await page.setViewportSize(size)
}

/** A 1080x1350 PNG in one color with a big letter, so the order of photos shows in captures. */
async function letterPng(page: Page, color: string, letter: string) {
  const base64 = await page.evaluate(
    async ([fill, text]) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 1080, height: 1350 })
      const context = canvas.getContext('2d')!
      context.fillStyle = fill
      context.fillRect(0, 0, 1080, 1350)
      context.fillStyle = 'white'
      context.font = 'bold 600px sans-serif'
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      context.fillText(text, 540, 675)
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let binary = ''
      for (const b of bytes) binary += String.fromCharCode(b)
      return btoa(binary)
    },
    [color, letter] as const,
  )
  return Buffer.from(base64, 'base64')
}
const LETTERS = [['a', '#548CFF'], ['b', '#F59E0B'], ['c', '#10B981']] as const

const todayLabel = (page: Page) => page.evaluate(() => new Intl.DateTimeFormat('en', { weekday: 'long', month: 'short', day: 'numeric' }).format(new Date()))

/** The composer's handles on a page. */
function composer(page: Page) {
  const dialog = page.getByRole('dialog')
  const chips = dialog.getByRole('group', { name: 'Accounts' })
  const chip = (name: RegExp) => chips.getByRole('button', { name })
  const tiles = dialog.getByRole('list', { name: /^Files in order/ }).getByRole('listitem')
  return {
    dialog,
    chip,
    tiles,
    tab: (name: string) => dialog.getByRole('tablist', { name: 'Edit for' }).getByRole('tab', { name }),
    /** "pressed/enabled sublabel": whether the account posts, can be toggled, and what it gets or why not. */
    state: async (name: RegExp) => `${await chip(name).getAttribute('aria-pressed')}/${(await chip(name).isDisabled()) ? 'off' : 'on'} ${(await chip(name).locator('span.block.text-xs').textContent()) ?? ''}`,
    reason: async (name: string) => ((await dialog.locator('[id^="reason-"]').filter({ hasText: name }).textContent()) ?? '').trim(),
    async open() {
      await page.getByRole('button', { name: '+ New', exact: true }).first().click()
      await page.getByRole('button', { name: 'New post', exact: true }).click()
      await dialog.getByRole('heading', { name: 'New post' }).waitFor()
    },
    async add(files: File[], label = 'Add files') {
      const before = await tiles.count()
      await dialog.getByLabel(label).setInputFiles(files)
      await until(`${files.length} uploads`, async () => ((await tiles.count()) === before + files.length && (await dialog.getByRole('progressbar').count()) === 0 ? true : null), 60_000)
    },
    async close() {
      await dialog.getByRole('button', { name: 'Close' }).first().click()
      await until('the composer to close', async () => ((await dialog.count()) === 0 ? true : null))
    },
  }
}

/** Posts a video to @danakim as a Short, the only account picked: what YouTube can't take, its settings, the cover, and
 *  the file sent in parts. `video` is a vertical MP4 over 8 MiB, `wide` a landscape one. */
export async function verifyYoutubeShort({ page, base, thisBrand, video, wide }: { page: Page; base: string; thisBrand: string; video: Buffer; wide: Buffer }) {
  const c = composer(page)
  const { dialog, chip } = c
  const danakim = /YouTube @danakim/
  await page.goto(`${base}/calendar`)
  await hydrated(page, 'main button')
  await c.open()
  await c.add([{ name: 'wide.mp4', mimeType: 'video/mp4', buffer: wide }], 'Photos or videos')
  await chip(danakim).waitFor()
  expectEqual('a landscape video greys YouTube out and says why', `${await c.state(danakim)} | ${await c.reason('@danakim')}`, "false/off can't post this | @danakim · YouTube Shorts are vertical or square. Pick a video that is.")
  await shots(page, 'youtube-short-landscape')
  await dialog.getByRole('button', { name: 'Remove file 1' }).click()
  await c.add([{ name: 'short.mp4', mimeType: 'video/mp4', buffer: video }], 'Photos or videos')
  // From the last one back: unpicking an account shifts the ones after it.
  for (const other of (await dialog.getByRole('group', { name: 'Accounts' }).getByRole('button', { pressed: true }).all()).reverse()) {
    if (!danakim.test((await other.textContent()) ?? '')) await other.click()
  }
  expectEqual('a vertical video is a Short', await c.state(danakim), 'true/on Short')
  const post = dialog.getByRole('button', { name: 'Post to YouTube' })
  expectEqual('Post waits for the YouTube settings', await post.isDisabled(), true)

  await dialog.getByRole('button', { name: /finish its YouTube settings/ }).click()
  const form = dialog.getByRole('region', { name: 'YouTube settings' })
  expectEqual(
    'the title starts empty, visibility is Public, and made for kids has no answer',
    JSON.stringify([await form.getByLabel('Title').inputValue(), await form.getByRole('combobox', { name: /^Visibility/ }).textContent(), await form.getByRole('combobox', { name: /made for kids/ }).textContent()]),
    JSON.stringify(['', 'Public', 'Choose an answer']),
  )
  await form.getByLabel('Title').fill('Three > two')
  await form.getByRole('alert').waitFor()
  await form.getByLabel('Title').fill('My first Short')
  await pickOption(form, 'Visibility', 'Unlisted')
  await pickOption(form, 'Is this video made for kids?', "No, it's not made for kids")
  await dialog.getByLabel('Caption for @danakim').fill('I <3 this')
  expectEqual('YouTube takes no angle bracket in the description', await post.isDisabled(), true)
  await dialog.getByLabel('Caption for @danakim').fill('Made with Glendy')
  await dialog.getByRole('button', { name: 'Choose cover' }).click()
  await until('the filmstrip cut from the video', async () => ((await dialog.locator('[style*="data:image/jpeg"]').count()) > 3 ? true : null), 15_000)
  await dialog.getByRole('slider', { name: 'Cover frame' }).press('ArrowRight')
  await dialog.getByText('Previewing 0:01').waitFor()
  await dialog.getByRole('button', { name: 'Use this frame' }).click()
  expectEqual(
    "the creator certifies the video beside Post, with links to YouTube's rules",
    JSON.stringify(await dialog.getByRole('link', { name: /Community Guidelines|Terms of Service/ }).allTextContents()),
    JSON.stringify(['Community Guidelines', 'Terms of Service']),
  )
  await until('Post to be ready', async () => ((await post.isEnabled()) ? true : null), 5000)
  await shots(page, 'youtube-short-settings')
  await post.click()
  await dialog.getByRole('heading', { name: /post is live$/ }).waitFor({ timeout: 120_000 })
  await shots(page, 'youtube-short-posted')

  const sent = ((await (await fetch(`http://localhost:${FAKE_YOUTUBE_PORT}/__fake/videos`)).json()) as FakeYoutubeVideo[]).at(-1)!
  expectEqual(
    'YouTube received the settings, the whole file in 8 MiB parts, and the frame as its thumbnail',
    JSON.stringify([sent.title, sent.description, sent.privacyStatus, sent.madeForKids, sent.parts, sent.sha256, Number(sent.thumbnailBytes) > 1000]),
    JSON.stringify(['My first Short', 'Made with Glendy', 'unlisted', false, Math.ceil(video.length / (8 * 1024 ** 2)), createHash('sha256').update(video).digest('hex'), true]),
  )
  const [job] = d1Rows(`select status, permalink from publish_job where platform = 'youtube' and brand_id in (${thisBrand}) order by rowid desc limit 1`)
  expectEqual('the job ends published with a link to the Short', JSON.stringify(job), JSON.stringify({ status: 'published', permalink: `https://www.youtube.com/shorts/${sent.id}` }))
  await dialog.getByRole('link', { name: 'See it in your calendar' }).click()
}

export async function verifyComposer({ page, base, thisBrand, png, video, longVideo }: Args) {
  const c = composer(page)
  const { dialog, chip, tiles, tab } = c
  const coverRow = () => dialog.locator('div.flex.items-center.gap-3').filter({ hasText: /^Cover/ }).first()
  /** Opens the cover step from `button`, moves the scrubber a second along per `presses` by keyboard to `seconds`, and
   *  uses that frame. */
  async function pickFrame(button: string, presses: number, seconds: number, shot: string) {
    await dialog.getByRole('button', { name: button }).click()
    await dialog.getByRole('heading', { name: 'Cover' }).waitFor()
    const strip = dialog.locator('[style*="data:image/jpeg"]')
    await until('the filmstrip cut from the video', async () => ((await strip.count()) > 3 ? true : null), 15_000)
    for (let n = 0; n < presses; n++) await dialog.getByRole('slider', { name: 'Cover frame' }).press('ArrowRight')
    await dialog.getByText(`Previewing 0:0${seconds}`).waitFor()
    await shots(page, shot)
    await dialog.getByRole('button', { name: 'Use this frame' }).click()
    await dialog.getByRole('heading', { name: 'New post' }).waitFor()
  }
  /** Turns the page right to left, mirrors the composer, reorders by key and by mouse, and puts everything back. */
  async function verifyRtlOrder() {
    const turn = (dir: string) => page.evaluate((to) => void (document.documentElement.dir = to), dir)
    const order = () => tiles.locator('img').evaluateAll((all) => all.map((img) => (img as HTMLImageElement).src))
    const press = (at: number, key: string) => tiles.nth(at).getByRole('button').first().press(key)
    const drag = async (at: number, over: number, side: 1 | -1) => {
      const [tile, end] = [(await tiles.nth(at).boundingBox())!, (await tiles.nth(over).boundingBox())!]
      await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2)
      await page.mouse.down()
      await page.mouse.move(end.x + end.width / 2 + side * (end.width / 2 - 4), end.y + end.height / 2, { steps: 12 })
      await page.mouse.up()
    }
    const [a, b, c] = await order()
    expectEqual('right to left, every box of the composer is the mirror image of its place', (await unmirrored(page)).join('\n'), '')
    await turn('rtl')
    await shots(page, 'composer-rtl')
    const seen: string[] = []
    const note = async () => seen.push((await order()).map((src) => 'abc'[[a, b, c].indexOf(src)]).join(''))
    await press(0, 'ArrowLeft')
    await note()
    await press(1, 'ArrowRight')
    await note()
    await drag(0, 2, -1)
    await note()
    await drag(2, 0, 1)
    await note()
    await turn('ltr')
    expectEqual('right to left, the left arrow and a drag to the left move a photo later, and the right ones bring it back', seen.join(' '), 'bac abc bca abc')
  }
  const [{ id: brandId }] = d1Rows(thisBrand)
  const [{ id: bakeryId }] = d1Rows(`select a.id from social_account a where a.platform = 'facebook'`)
  const newest = (kind: string) =>
    d1Rows(
      `select m.id, m.kind, m.status, m.content_type as type, m.file_name as name, m.size_bytes as size, m.width, m.height, m.duration_ms between 3500 and 4500 as duration, m.upload_id as uploadId
       from media m where m.brand_id in (${thisBrand}) and m.kind = '${kind}' order by m.created_at desc, m.rowid desc limit 1`,
    )[0]

  await page.goto(`${base}/publish`)
  await page.waitForURL(`${base}/calendar`)
  ok('/publish redirects to the content calendar')
  await hydrated(page, 'main button')
  await c.open()
  await shots(page, 'composer-empty')

  // A photo and a video at once: both upload, the photo redrawn as JPEG, the video with its poster frame.
  await c.add(
    [
      { name: 'cover.png', mimeType: 'image/png', buffer: png },
      { name: 'sample.mp4', mimeType: 'video/mp4', buffer: video },
    ],
    'Photos or videos',
  )
  const photoRow = newest('image')
  const videoRow = newest('video')
  expectEqual(
    'a dropped PNG is converted to JPEG in the browser before upload',
    JSON.stringify({ ...photoRow, id: undefined, size: undefined, duration: undefined }),
    JSON.stringify({ kind: 'image', status: 'ready', type: 'image/jpeg', name: 'cover.jpg', width: 1080, height: 1350, uploadId: null }),
  )
  expectEqual(
    'a video dropped with it is saved ready in D1 with its size, dimensions and duration',
    JSON.stringify({ ...videoRow, id: undefined }),
    JSON.stringify({ kind: 'video', status: 'ready', type: 'video/mp4', name: 'sample.mp4', size: video.length, width: 720, height: 1280, duration: 1, uploadId: null }),
  )
  expectEqual(
    'the video bytes are in the local R2 bucket under the brand, with a JPEG poster frame beside them',
    `${r2Object(`brands/${brandId}/media/${videoRow.id}`).equals(video)} ${r2Object(`brands/${brandId}/media/${videoRow.id}.poster.jpg`).subarray(0, 2).toString('hex')}`,
    'true ffd8',
  )

  // A photo and a video: Instagram makes a carousel; the Page and TikTok grey out with their reasons.
  await dialog.getByText('carousel · 1 photo, 1 video').waitFor()
  expectEqual(
    'with a photo and a video, @dana.studio gets a carousel; the Page and @dana.kim grey out, and the accounts without posting say Reconnect',
    JSON.stringify([
      await c.state(/dana\.studio/),
      await c.state(/Dana's Bakery/),
      await c.state(/dana\.kim/),
      await c.state(/dana\.makes/),
      await c.state(/dana\.cooks/),
      await c.reason("Dana's Bakery"),
      await c.reason('@dana.kim'),
      await c.reason('@dana.cooks'),
    ]),
    JSON.stringify([
      'true/on carousel · no music',
      'false/off photos only',
      'false/off one video only',
      'false/off reconnect',
      'false/off reconnect',
      "Dana's Bakery · Facebook takes several files only as photos.",
      '@dana.kim · TikTok posts a video on its own.',
      '@dana.cooks · Reconnect and allow posting Reconnect',
    ]),
  )
  await shots(page, 'composer-mixed')
  await dialog.getByRole('button', { name: 'Remove file 2' }).click()
  await until('one file left', async () => ((await tiles.count()) === 1 ? true : null))
  expectEqual(
    'removing the video brings the Page and @dana.kim back, picked, with what each makes of one photo',
    JSON.stringify([await c.state(/dana\.studio/), await c.state(/Dana's Bakery/), await c.state(/dana\.kim/), await dialog.locator('[id^="reason-"]').count()]),
    JSON.stringify(['true/on photo', 'true/on photo', 'true/on photo post', 2]),
  )
  await shots(page, 'composer-photo')

  // One video: a Reel on Instagram and the Page, a video on TikTok, which waits for its settings.
  await dialog.getByRole('button', { name: 'Remove file 1' }).click()
  await c.add([{ name: 'sample.mp4', mimeType: 'video/mp4', buffer: video }], 'Photos or videos')
  await dialog.getByText('video · 0:04').waitFor()
  const postButton = dialog.getByRole('button', { name: 'Post to 3 accounts' })
  const waiting = dialog.getByRole('button', { name: '@dana.kim · finish its TikTok settings' })
  expectEqual(
    'one video is a Reel on Instagram and the Page and a video on TikTok; All says @dana.kim needs its settings and Post waits',
    JSON.stringify([await c.state(/dana\.studio/), await c.state(/Dana's Bakery/), await c.state(/dana\.kim/), await waiting.count(), await postButton.isDisabled()]),
    JSON.stringify(['true/on reel', 'true/on reel', 'true/on video', 1, true]),
  )
  await dialog.getByLabel('Caption', { exact: true }).fill('Verify post #glendy')
  // A frame of the video as the shared cover: the scrubber over frames the browser cut from the picked file.
  expectEqual('the cover starts on the first frame', await coverRow().textContent(), 'CoverFirst frameChoose')
  await pickFrame('Choose cover', 1, 1, 'composer-cover-video')
  expectEqual('Use this frame sets the shared cover', await coverRow().textContent(), 'CoverFrame at 0:01Change')
  await waiting.click()
  expectEqual('the amber pill opens @dana.kim’s tab', await tab('@dana.kim').getAttribute('aria-selected'), 'true')

  // TikTok's Content Sharing Guidelines, in @dana.kim's tab.
  const tiktokForm = dialog.getByRole('region', { name: 'TikTok settings' })
  await tiktokForm.getByText('Posting to TikTok as Dana Kim').waitFor()
  ok("@dana.kim's tab queries creator_info and shows the creator nickname")
  const privacy = tiktokForm.getByRole('combobox', { name: /^Who can view this video/ })
  expectEqual(
    'privacy has no default, and lists exactly the levels creator_info returned',
    JSON.stringify([
      await privacy.textContent(),
      await (async () => {
        await privacy.click()
        const names = await tiktokForm.getByRole('option').allTextContents()
        await page.keyboard.press('Escape')
        return names
      })(),
    ]),
    JSON.stringify(['Choose who can view', ['Everyone', 'Friends', 'Only me']]),
  )
  const interactions = ['Comment', 'Duet', 'Stitch'].map((name) => tiktokForm.getByRole('checkbox', { name: new RegExp(`^${name}`) }))
  expectEqual(
    'Comment, Duet and Stitch start off, and Stitch is disabled because creator_info says so',
    JSON.stringify(await Promise.all(interactions.map(async (box) => [await box.isChecked(), await box.isDisabled()]))),
    JSON.stringify([
      [false, false],
      [false, false],
      [false, true],
    ]),
  )
  const disclose = tiktokForm.getByRole('switch', { name: 'Disclose video content' })
  expectEqual('the content disclosure switch starts off', await disclose.isChecked(), false)
  await pickOption(tiktokForm, 'Who can view this video', 'Only me')
  await disclose.check()
  await tiktokForm.getByText('You need to indicate if your content promotes yourself, a third party, or both.').waitFor()
  const disabledSoon = (button: Locator) => until('the button to disable', async () => (await button.isDisabled()) || null, 5000).catch(() => false)
  expectEqual('with disclosure on and nothing chosen, Post is disabled', await disabledSoon(postButton), true)
  const brandedContent = tiktokForm.getByRole('checkbox', { name: /^Branded content/ })
  expectEqual('Branded content is disabled while only the creator can view', await brandedContent.isDisabled(), true)
  await pickOption(tiktokForm, 'Who can view this video', 'Everyone')
  await brandedContent.check()
  await tiktokForm.getByText("Your video will be labeled as 'Paid partnership'").waitFor()
  await dialog.getByRole('link', { name: 'Branded Content Policy' }).waitFor()
  await privacy.click()
  expectEqual("with Branded content on, 'Only me' can't be chosen", await tiktokForm.getByRole('option', { name: /^Only me/ }).getAttribute('aria-disabled'), 'true')
  await page.keyboard.press('Escape')
  await brandedContent.uncheck()
  await tiktokForm.getByRole('checkbox', { name: 'Your brand' }).check()
  await tiktokForm.getByText("Your video will be labeled as 'Promotional content'").waitFor()
  expectEqual(
    'Your brand alone shows the Promotional content label and only the Music Usage Confirmation',
    JSON.stringify(await dialog.getByRole('link', { name: /Music Usage Confirmation|Branded Content Policy/ }).allTextContents()),
    JSON.stringify(['Music Usage Confirmation']),
  )
  await interactions[0].check()
  expectEqual("TikTok's tab shows the shared caption until it gets its own", await dialog.getByLabel('Caption for @dana.kim').inputValue(), 'Verify post #glendy')
  expectEqual("TikTok's tab shows the shared frame", await coverRow().textContent(), 'CoverFrame at 0:01 · same as AllPick a frame')
  await dialog.getByRole('button', { name: 'Pick a frame cover' }).click()
  expectEqual("TikTok's cover step has frames only: no upload", await dialog.getByRole('radiogroup', { name: 'Cover from' }).count(), 0)
  await dialog.getByRole('button', { name: 'Back' }).click()
  // It opens on the shared frame, a second in.
  await pickFrame('Pick a frame cover', 1, 2, 'composer-cover-tiktok')
  expectEqual(
    "@dana.kim's own frame, with its TikTok settings kept while the cover step was open",
    JSON.stringify([await coverRow().textContent(), await tiktokForm.getByRole('checkbox', { name: 'Your brand' }).isChecked()]),
    JSON.stringify(['CoverFrame at 0:02 · Use sharedPick a frame', true]),
  )
  await shots(page, 'composer-tiktok-tab')

  // @dana.studio gets its own caption; the others keep the shared one.
  await tab('@dana.studio').click()
  await dialog.getByLabel('Caption for @dana.studio').fill('Reel from Glendy')
  await dialog.getByRole('button', { name: 'Use shared' }).first().waitFor()
  await dialog.getByRole('button', { name: 'Choose cover' }).click()
  await dialog.getByRole('radio', { name: 'Upload' }).click()
  await dialog.getByLabel('Cover photo').setInputFiles({ name: 'studio.png', mimeType: 'image/png', buffer: png })
  const useCover = dialog.getByRole('button', { name: 'Use this cover' })
  await until('the cover photo to upload', async () => ((await useCover.isEnabled()) ? true : null), 30_000)
  await shots(page, 'composer-cover-upload')
  await useCover.click()
  const trial = dialog.getByRole('switch', { name: 'Trial reel' })
  const shareIfGood = dialog.getByRole('switch', { name: 'Share with followers if it does well' })
  expectEqual('trial reel starts off, with no nested switch', JSON.stringify([await trial.isChecked(), await shareIfGood.count()]), JSON.stringify([false, 0]))
  await trial.check()
  expectEqual('turning trial reel on shows "Share with followers if it does well", on', await shareIfGood.isChecked(), true)
  await shareIfGood.uncheck()
  expectEqual(
    "@dana.studio's own photo cover, and its chip says trial reel",
    JSON.stringify([await coverRow().textContent(), await c.state(/dana\.studio/)]),
    JSON.stringify(['CoverYour photo · Use sharedChange', 'true/on trial reel']),
  )
  await shots(page, 'composer-account-tab')
  await tab('All').click()
  expectEqual(
    'back on All: the shared caption, "2 customized", and Post to 3 accounts ready',
    JSON.stringify([await dialog.getByLabel('Caption', { exact: true }).inputValue(), await dialog.getByText('2 customized').count(), await postButton.isEnabled()]),
    JSON.stringify(['Verify post #glendy', 1, true]),
  )
  await dialog.getByRole('button', { name: 'Change cover' }).click()
  await dialog.getByRole('radio', { name: 'Upload' }).click()
  expectEqual(
    "All's upload says which accounts keep their own cover",
    JSON.stringify(await dialog.getByRole('listitem').allTextContents()),
    JSON.stringify(['@dana.kim · keeps its own cover.', '@dana.studio · keeps its own cover.']),
  )
  await dialog.getByRole('button', { name: 'Back' }).click()
  await shots(page, 'composer-all-tab')

  await postButton.click()
  await dialog.getByRole('heading', { name: 'Your first post is live' }).waitFor({ timeout: 120_000 })
  const row = (name: string) => dialog.getByRole('listitem').filter({ hasText: name })
  expectEqual(
    'the first post ever: each account says it posted and what it got, TikTok with the note its guidelines require',
    JSON.stringify(await Promise.all(['@dana.studio', "Dana's Bakery", '@dana.kim'].map((n) => row(n).getByRole('status').textContent()))),
    JSON.stringify(['Posted · reel', 'Posted · reel', 'Posted · video. It can take a few minutes to show on your profile.']),
  )
  await shots(page, 'composer-posted')
  const [post] = d1Rows(`select id, caption, source from publish_post where brand_id in (${thisBrand}) order by created_at desc, rowid desc limit 1`)
  const jobs = d1Rows(`select platform, caption, status from publish_job where post_id = '${post.id}' order by platform`)
  const coverRowOf = (name: string) => d1Rows(`select id, content_type as type, status from media where brand_id in (${thisBrand}) and file_name = '${name}' order by rowid desc limit 1`)[0]
  const [studioCover, frameCover] = [coverRowOf('studio-cover.jpg'), coverRowOf('cover-1000.jpg')]
  const settingsOf = (platform: string) => JSON.parse(String(d1Rows(`select settings from publish_job where post_id = '${post.id}' and platform = '${platform}'`)[0].settings))
  expectEqual(
    "each job's settings in D1: Instagram's photo and a trial left to share by hand, the Page's frame as a JPEG cut in the browser, TikTok's own frame",
    JSON.stringify([settingsOf('instagram'), settingsOf('facebook'), settingsOf('tiktok').cover, studioCover.type, frameCover.type]),
    JSON.stringify([
      { cover: { kind: 'image', mediaId: studioCover.id }, trial: { shareIfGood: false } },
      { cover: { kind: 'image', mediaId: frameCover.id } },
      { kind: 'frame', ms: 2000 },
      'image/jpeg',
      'image/jpeg',
    ]),
  )
  expectEqual(
    "one upload post with a job per account: @dana.studio's own caption, the shared one for the others",
    JSON.stringify([post.caption, post.source, jobs]),
    JSON.stringify([
      'Verify post #glendy',
      'upload',
      [
        { platform: 'facebook', caption: 'Verify post #glendy', status: 'published' },
        { platform: 'instagram', caption: 'Reel from Glendy', status: 'published' },
        { platform: 'tiktok', caption: 'Verify post #glendy', status: 'published' },
      ],
    ]),
  )
  const sent = FAKE_TIKTOK_POSTS.at(-1)!
  const [tiktokJob] = d1Rows(`select remote_id as remoteId, permalink from publish_job where post_id = '${post.id}' and platform = 'tiktok'`)
  expectEqual(
    'TikTok received the chosen settings and the whole video by PULL_FROM_URL, and the job links to it',
    JSON.stringify({ ...sent.postInfo, bytes: sent.media?.[0].bytes.equals(video), type: sent.media?.[0].contentType, link: tiktokJob.permalink }),
    JSON.stringify({
      title: 'Verify post #glendy',
      privacy_level: 'PUBLIC_TO_EVERYONE',
      disable_comment: false,
      disable_duet: true,
      disable_stitch: true,
      brand_content_toggle: false,
      brand_organic_toggle: true,
      video_cover_timestamp_ms: 2000,
      bytes: true,
      type: 'video/mp4',
      link: `https://www.tiktok.com/@dana.kim/video/${fakeTiktokPostId(String(tiktokJob.remoteId))}`,
    }),
  )
  const metaPost = (kind: string) => FAKE_META_POSTS.filter((p) => p.kind === kind).at(-1)!
  expectEqual(
    'Instagram took the video as a Reel with its own caption, and the Page as a Reel with the shared one, both fetched from the signed URL',
    JSON.stringify([metaPost('instagram_reel'), metaPost('page_reel')].map((p) => [p.caption, p.contentType, p.bytes.equals(video)])),
    JSON.stringify([
      ['Reel from Glendy', 'video/mp4', true],
      ['Verify post #glendy', 'video/mp4', true],
    ]),
  )
  const igReel = metaPost('instagram_reel')
  const pageReel = metaPost('page_reel')
  const thumbnail = typeof pageReel.thumbnail === 'object' ? pageReel.thumbnail : null
  expectEqual(
    "Instagram's REELS container got the uploaded photo by cover_url, trial_params MANUAL and no share_to_feed; the Page's Reel got the frame JPEG at /thumbnails",
    JSON.stringify([
      igReel.reel?.thumbOffset,
      igReel.reel?.cover?.bytes.equals(r2Object(`brands/${brandId}/media/${studioCover.id}`)),
      igReel.reel?.trialParams,
      igReel.reel?.shareToFeed,
      thumbnail?.bytes.equals(r2Object(`brands/${brandId}/media/${frameCover.id}`)),
      thumbnail?.type,
      thumbnail?.preferred,
    ]),
    JSON.stringify([null, true, '{"graduation_strategy":"MANUAL"}', null, true, 'image/jpeg', 'true']),
  )

  await dialog.getByRole('link', { name: 'See it in your calendar' }).click()
  await until('the composer to close', async () => ((await dialog.count()) === 0 ? true : null))
  const today = page.getByRole('region', { name: await todayLabel(page) })
  const poster = today.locator('img[src$="/poster"]')
  await until('the post in today with its poster', async () => ((await poster.count()) === 1 && (await poster.evaluate((img: HTMLImageElement) => img.naturalWidth > 0)) ? true : null), 15_000)
  ok("See it in your calendar closes the composer on today's cell, where the post shows its video's poster frame")
  await shots(page, 'composer-in-calendar')

  // Three photos: reordered by keyboard and by mouse, cropped square, posted to Instagram and the Page.
  await c.open()
  const photos = await Promise.all(LETTERS.map(async ([n, color]) => ({ name: `${n}.png`, mimeType: 'image/png', buffer: await letterPng(page, color, n.toUpperCase()) })))
  await c.add(photos, 'Photos or videos')
  await dialog.getByText('carousel · 3 photos').waitFor()
  await tiles.nth(2).getByRole('button', { name: 'File 3, a photo' }).focus()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  // Then a drag: the second tile past the third.
  const [from, to] = [await tiles.nth(1).boundingBox(), await tiles.nth(2).boundingBox()]
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
  await page.mouse.down()
  await page.mouse.move(from!.x + 30, from!.y + from!.height / 2, { steps: 4 })
  await page.mouse.move(to!.x + to!.width - 4, to!.y + to!.height / 2, { steps: 8 })
  await page.mouse.up()
  await verifyRtlOrder()
  await dialog.getByRole('radiogroup', { name: 'Slide shape' }).getByRole('radio', { name: '1:1' }).click()
  expectEqual(
    'three photos make a carousel, a multi-photo post and a TikTok photo post, and the 1:1 switch squares the tiles',
    JSON.stringify([
      await c.state(/dana\.studio/),
      await c.state(/Dana's Bakery/),
      await c.state(/dana\.kim/),
      await tiles.first().getByRole('button').first().evaluate((b) => b.getBoundingClientRect().width === b.getBoundingClientRect().height),
    ]),
    JSON.stringify(['true/on carousel · no music', 'true/on multi-photo', 'true/on photo post', true]),
  )
  await chip(/dana\.kim/).click()
  await dialog.getByLabel('Caption', { exact: true }).fill('Three photos, squared')
  await shots(page, 'composer-carousel')
  await dialog.getByRole('button', { name: 'Post to 2 accounts' }).click()
  await dialog.getByRole('heading', { name: 'Your post is live' }).waitFor({ timeout: 120_000 })
  const [carouselPost] = d1Rows(`select id from publish_post where brand_id in (${thisBrand}) order by created_at desc, rowid desc limit 1`)
  const filesOf = (platform: string) =>
    d1Rows(
      `select m.file_name as name, m.width || 'x' || m.height as size from publish_job j join publish_job_media x on x.job_id = j.id join media m on m.id = x.media_id
       where j.post_id = '${carouselPost.id}' and j.platform = '${platform}' order by x.ordinal`,
    ).map((f) => `${f.name} ${f.size}`)
  const squared = ['c-1x1.jpg 1080x1080', 'b-1x1.jpg 1080x1080', 'a-1x1.jpg 1080x1080']
  expectEqual('each job posts the photos cropped to 1:1 in the order they were put in', JSON.stringify([filesOf('instagram'), filesOf('facebook')]), JSON.stringify([squared, squared]))
  expectEqual(
    'Instagram got one CAROUSEL of the three and the Page one multi-photo post, in that order',
    JSON.stringify([metaPost('instagram_carousel'), metaPost('page_photos')].map((p) => [p.caption, p.items?.length])),
    JSON.stringify([
      ['Three photos, squared', 3],
      ['Three photos, squared', 3],
    ]),
  )
  await c.close()

  // A video over 90 seconds: the Page can't take it as a Reel.
  await c.open()
  await c.add([{ name: 'long.mp4', mimeType: 'video/mp4', buffer: longVideo() }], 'Photos or videos')
  expectEqual(
    'a video over 90 seconds greys out the Page, since a Reel runs 3 to 90 seconds',
    JSON.stringify([await c.state(/Dana's Bakery/), await c.reason("Dana's Bakery")]),
    JSON.stringify(["false/off can't post this", "Dana's Bakery · This video is longer than the account can post. Trim it and try again."]),
  )
  await shots(page, 'composer-reel-too-long')
  await c.close()
  if (process.env.VERIFY_RECORD) {
    await record(page, base, process.env.VERIFY_RECORD)
    await recordCover(page, base, process.env.VERIFY_RECORD, video, png)
  }
  return { videoId: String(videoRow.id), bakeryId }
}

/** With VERIFY_RECORD=<dir>, films the composer at a viewer's pace for the PR: composer.mp4 and composer.gif. */
async function record(page: Page, base: string, dir: string) {
  const size = { width: 1280, height: 860 }
  const context = await page.context().browser()!.newContext({ storageState: await page.context().storageState(), viewport: size, recordVideo: { dir, size } })
  const film = await context.newPage()
  const c = composer(film)
  const pause = (ms = 1000) => film.waitForTimeout(ms)
  await film.goto(`${base}/calendar`)
  await hydrated(film, 'main button')
  await pause()
  await c.open()
  await pause()
  await c.add(await Promise.all(LETTERS.map(async ([n, color]) => ({ name: `${n}.png`, mimeType: 'image/png', buffer: await letterPng(film, color, n.toUpperCase()) }))), 'Photos or videos')
  await pause()
  const [from, to] = [await c.tiles.nth(0).boundingBox(), await c.tiles.nth(2).boundingBox()]
  await film.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
  await film.mouse.down()
  await film.mouse.move(to!.x + to!.width - 4, to!.y + to!.height / 2, { steps: 25 })
  await film.mouse.up()
  await pause()
  await c.chip(/dana\.kim/).click()
  await pause(600)
  await c.dialog.getByLabel('Caption', { exact: true }).pressSequentially('A, B, C. Easy as that.', { delay: 30 })
  await pause(600)
  await c.tab('@dana.studio').click()
  await pause(600)
  await c.dialog.getByLabel('Caption for @dana.studio').fill('')
  await c.dialog.getByLabel('Caption for @dana.studio').pressSequentially('Swipe to the end →', { delay: 30 })
  await pause(600)
  await c.tab('All').click()
  await pause()
  await c.dialog.getByRole('button', { name: /^Post to/ }).click()
  await c.dialog.getByRole('heading', { name: /is live$/ }).waitFor({ timeout: 120_000 })
  await pause(1800)
  await c.dialog.getByRole('link', { name: 'See it in your calendar' }).click()
  await pause(2000)
  await saveFilm(film, dir, 'composer')
}

/** Closes the filming page's context and keeps its video as `<name>.mp4` and `<name>.gif` in `dir`. */
async function saveFilm(film: Page, dir: string, name: string) {
  const video = film.video()!
  await film.context().close()
  const mp4 = join(dir, `${name}.mp4`)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', await video.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4])
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', 'fps=8,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer', join(dir, `${name}.gif`)])
  rmSync(await video.path())
  ok(`filmed ${name} to ${mp4}`)
}

/** Films a reel's cover: a frame for every account, a photo and a trial reel for @dana.studio, then Post. */
async function recordCover(page: Page, base: string, dir: string, video: Buffer, png: Buffer) {
  const size = { width: 1280, height: 900 }
  const context = await page.context().browser()!.newContext({ storageState: await page.context().storageState(), viewport: size, recordVideo: { dir, size } })
  const film = await context.newPage()
  const c = composer(film)
  const pause = (ms = 1000) => film.waitForTimeout(ms)
  await film.goto(`${base}/calendar`)
  await hydrated(film, 'main button')
  await c.open()
  await c.add([{ name: 'sample.mp4', mimeType: 'video/mp4', buffer: video }], 'Photos or videos')
  await c.chip(/dana\.kim/).click()
  await c.dialog.getByLabel('Caption', { exact: true }).pressSequentially('Cover picked, trial on.', { delay: 30 })
  await pause(600)
  await c.dialog.getByRole('button', { name: 'Choose cover' }).click()
  await until('the filmstrip', async () => ((await c.dialog.locator('[style*="data:image/jpeg"]').count()) > 3 ? true : null), 15_000)
  await pause(800)
  const track = (await c.dialog.getByRole('slider', { name: 'Cover frame' }).locator('..').boundingBox())!
  await film.mouse.move(track.x + 4, track.y + track.height / 2)
  await film.mouse.down()
  await film.mouse.move(track.x + track.width * 0.6, track.y + track.height / 2, { steps: 30 })
  await film.mouse.up()
  await pause()
  await c.dialog.getByRole('button', { name: 'Use this frame' }).click()
  await pause()
  await c.tab('@dana.studio').click()
  await pause(600)
  await c.dialog.getByRole('button', { name: 'Choose cover' }).click()
  await pause(600)
  await c.dialog.getByRole('radio', { name: 'Upload' }).click()
  await c.dialog.getByLabel('Cover photo').setInputFiles({ name: 'film.png', mimeType: 'image/png', buffer: png })
  const use = c.dialog.getByRole('button', { name: 'Use this cover' })
  await until('the cover photo', async () => ((await use.isEnabled()) ? true : null), 30_000)
  await pause()
  await use.click()
  await pause(600)
  await c.dialog.getByRole('switch', { name: 'Trial reel' }).check()
  await pause()
  await c.tab('All').click()
  await pause(600)
  await c.dialog.getByRole('button', { name: /^Post to/ }).click()
  await c.dialog.getByRole('heading', { name: /is live$/ }).waitFor({ timeout: 120_000 })
  await pause(2000)
  await saveFilm(film, dir, 'reel-cover')
}

