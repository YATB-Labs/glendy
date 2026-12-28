// The content calendar (/calendar) for verify:flow: every post made through glendy in month, week and list views, the
// filters in the URL, a post's sheet with Try again, and the phone layout. Runs after the composer block, whose posts it shows,
// on the same brand: the fake TikTok, Instagram and Facebook accounts are connected.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { FAKE_META_PORT } from './fake-meta.ts'
import { d1Rows, expectEqual, hydrated, ok, pickOption, shot, shots, until } from './verify-harness.ts'

type PublishFn = <T>(name: string, data: unknown) => Promise<T>
type Ids = { page: Page; base: string; brandId: unknown; studioId: unknown; danaKimId: unknown; slides: string[]; publishFn: PublishFn }

const todayLabel = (page: Page) => page.evaluate(() => new Intl.DateTimeFormat('en', { weekday: 'long', month: 'short', day: 'numeric' }).format(new Date()))
const search = (page: Page) => Object.fromEntries([...new URL(page.url()).searchParams].map(([k, v]) => [k, v.startsWith('[') ? JSON.parse(v) : v]))

/** Before any post: today's cell holds the mascot and + New, each later day a +, earlier days nothing. */
export async function verifyCalendarEmpty(page: Page, base: string) {
  await page.goto(`${base}/calendar`)
  await hydrated(page, 'main a')
  const label = await todayLabel(page)
  await page.getByRole('region', { name: label }).getByRole('button', { name: '+ New', exact: true }).waitFor()
  const cells = await page.getByRole('region').evaluateAll((els, today) => {
    const at = els.findIndex((e) => e.getAttribute('aria-label') === today)
    const buttons = (e: Element) => [...e.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent!.replace(/\s+/g, ' ').trim()).join('|')
    return els.map((e, i) => `${i < at ? 'past' : i === at ? 'today' : 'future'}:${buttons(e)}`)
  }, label)
  expectEqual(
    'with no posts yet, the month is empty: today holds the mascot and + New, each later day a +, earlier days nothing',
    cells.filter((c) => !['past:', 'today:+ New', 'future:New on this day'].includes(c)).join(', '),
    '',
  )
  await shots(page, 'calendar-empty')
}

/** With no accounts connected: the filter row is one Connect chip, which opens the accounts sheet. */
export async function verifyCalendarNoAccounts(page: Page, base: string) {
  await page.goto(`${base}/calendar`)
  await hydrated(page, 'main button')
  await page.getByRole('region', { name: await todayLabel(page) }).getByRole('button', { name: 'Connect an account' }).waitFor()
  await shots(page, 'calendar-no-accounts')
  await page.getByRole('button', { name: '+ Connect an account' }).click()
  await page.getByRole('dialog', { name: 'Connected accounts' }).waitFor()
  ok('with no accounts, the calendar offers Connect an account in its filter row and in today, and the chip opens Accounts')
  await page.keyboard.press('Escape')
}

export async function verifyCalendar({ page, base, brandId, studioId, danaKimId, slides, publishFn }: Ids) {
  // A post Instagram refuses, made as a headless client would, for the sheet's Try again.
  await fetch(`http://localhost:${FAKE_META_PORT}/__fake/instagram/fail-carousel`, { method: 'POST' })
  const refused = { postId: crypto.randomUUID(), jobId: crypto.randomUUID() }
  await publishFn('publishPost', { postId: refused.postId, brandId, mediaIds: slides, caption: 'Refused then retried', targets: [{ accountId: studioId, jobId: refused.jobId, settings: {} }] })
  await until('the refused post to fail', () => (d1Rows(`select status from publish_job where id = '${refused.jobId}'`)[0]?.status === 'failed' ? true : null), 60_000)
  const total = Number(d1Rows(`select count(*) as n from publish_post where brand_id = '${brandId}'`)[0].n)

  const nav = page.getByRole('navigation', { name: 'App' })
  await nav.getByRole('link', { name: 'Content calendar' }).click()
  await page.waitForURL(`${base}/calendar`)
  await hydrated(page, 'main a')
  const label = await todayLabel(page)
  const today = page.getByRole('region', { name: label })
  await today.getByRole('button', { name: `+${total - 2} more` }).waitFor()
  expectEqual(`the month opens from the sidebar, today showing 2 of its ${total} posts, "+${total - 2} more" and its +`, await today.getByRole('button').count(), 4)
  await shots(page, 'calendar-month')
  await today.getByRole('button', { name: `+${total - 2} more` }).click()
  const popover = page.locator('[popover]:popover-open')
  await popover.waitFor()
  expectEqual(
    '"+N more" lists every post of the day, the refused one as Didn\'t post',
    JSON.stringify([await popover.getByRole('button').count(), await popover.getByRole('button', { name: /Refused then retried.*Didn't post/ }).count()]),
    JSON.stringify([total, 1]),
  )
  await page.keyboard.press('Escape')

  // An account chip filters the calendar through the URL.
  const chips = page.getByRole('group', { name: 'Filter by account' })
  await chips.getByRole('button', { name: '@dana.kim' }).click()
  await page.waitForURL((url) => url.searchParams.has('accounts'))
  await until('the filtered month', async () => ((await today.getByRole('button').count()) === 2 ? true : null))
  expectEqual(
    'the @dana.kim chip puts its id in the URL and leaves only its TikTok post on today',
    JSON.stringify([search(page).accounts, await today.getByRole('button', { name: /TikTok/ }).count()]),
    JSON.stringify([[danaKimId], 1]),
  )
  await chips.getByRole('button', { name: /^All/ }).click()
  await page.waitForURL((url) => !url.searchParams.has('accounts'))

  await page.getByRole('navigation', { name: 'Range' }).getByRole('link', { name: 'Week' }).click()
  await page.waitForURL((url) => url.searchParams.get('range') === 'week')
  await until('the week', async () => ((await today.getByRole('button').count()) === total + 1 ? true : null))
  ok(`Week stacks all ${total} of today's posts in its column (?range=week)`)
  await shots(page, 'calendar-week')

  await page.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'List' }).click()
  await page.waitForURL((url) => url.searchParams.get('view') === 'list')
  const list = page.getByRole('main').getByRole('listitem')
  await until('the list', async () => ((await list.count()) === total ? true : null))
  expectEqual('List shows every post under Today, newest first', await page.getByRole('heading', { level: 2 }).first().textContent().then((t) => t?.startsWith('Today · ')), true)
  await shots(page, 'calendar-list')
  await pickOption(page.getByRole('main'), 'Status', "Didn't post")
  await page.keyboard.press('Escape')
  await page.waitForURL((url) => url.searchParams.has('statuses'))
  await until('the filtered list', async () => ((await list.count()) === 1 ? true : null))
  expectEqual("the Status picker puts failed in the URL and leaves the refused post", JSON.stringify([search(page).statuses, await list.first().textContent().then((t) => t?.includes('Refused then retried'))]), JSON.stringify([['failed'], true]))

  // The sheet: files, caption, a row per account, and Try again on the refused one.
  await list.first().getByRole('button').click()
  const sheet = page.getByRole('dialog', { name: 'Refused then retried' })
  const row = sheet.getByRole('listitem', { name: '@dana.studio' })
  await row.getByRole('button', { name: 'Try again' }).waitFor()
  const files = sheet.getByRole('list', { name: 'Files in order' }).getByRole('button', { name: /^Open / })
  await files.nth(2).waitFor()
  expectEqual(
    'the sheet shows the three photos, the caption with Copy, and the refused account with its reason and Try again',
    JSON.stringify([
      await files.count(),
      await sheet.getByRole('button', { name: 'Copy' }).count(),
      await row.getByRole('status').textContent(),
      await sheet.getByRole('heading', { name: "Didn't go out" }).count(),
    ]),
    JSON.stringify([3, 1, 'The platform turned this post down.', 1]),
  )
  await page.waitForTimeout(400) // the sheet slides in
  await shots(page, 'calendar-detail')
  await files.first().click()
  const viewer = page.getByRole('dialog', { name: /^File \d$/ })
  await page.keyboard.press('ArrowRight')
  const second = viewer.getByRole('img', { name: 'File 2' })
  await until('the second photo to load', () => second.evaluate((i: HTMLImageElement) => (i.naturalWidth > 0 ? true : null)))
  await shot(page, 'calendar-photo')
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
  expectEqual('a photo opens full screen, the arrow key goes to the next, and Escape goes back to the sheet', await sheet.count(), 1)
  await row.getByRole('button', { name: 'Try again' }).click()
  await row.getByRole('link', { name: 'View post ↗' }).waitFor({ timeout: 60_000 })
  const jobs = d1Rows(`select id, status, permalink from publish_job where post_id = '${refused.postId}' order by rowid`)
  expectEqual(
    'Try again makes a second job on the same post, which posts; the row turns Posted with its link',
    JSON.stringify([jobs.map((j) => j.status), await row.getByRole('status').textContent(), await row.getByRole('link', { name: 'View post ↗' }).getAttribute('href') === jobs[1]?.permalink]),
    JSON.stringify([['failed', 'published'], 'Posted', true]),
  )
  await sheet.getByRole('heading', { name: 'Posted to 1 account' }).waitFor()
  await shots(page, 'calendar-detail-retried')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('main').getByText('No posts match these filters.').waitFor()
  ok('after Try again, the post leaves the Didn\'t post filter')
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.waitForURL((url) => !url.searchParams.has('statuses'))

  // Phones: the week strip and the day's agenda, never the month grid; a post opens as a bottom sheet.
  const size = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${base}/calendar`)
  await hydrated(page, 'main a')
  const strip = page.getByRole('tablist', { name: 'Days' })
  await strip.getByRole('tab', { name: label, selected: true }).waitFor()
  await until("the phone's agenda", async () => ((await page.getByRole('main').getByRole('listitem').count()) === total ? true : null))
  expectEqual('a phone shows the week strip with today picked and its posts below, and no month grid', await page.getByRole('region', { name: label }).count(), 0)
  if (process.env.VERIFY_SHOTS) await page.screenshot({ path: `${process.env.VERIFY_SHOTS}/calendar-phone-390.png` })
  await page.getByRole('main').getByRole('listitem').first().getByRole('button').click()
  await page.getByRole('dialog').getByRole('list', { name: 'Accounts' }).waitFor()
  await page.waitForTimeout(400)
  if (process.env.VERIFY_SHOTS) await page.screenshot({ path: `${process.env.VERIFY_SHOTS}/calendar-detail-phone-390.png` })
  ok('a post opens as a bottom sheet on a phone')
  await page.keyboard.press('Escape')
  if (size) await page.setViewportSize(size)
  if (process.env.VERIFY_RECORD) await record({ page, base, brandId, studioId, danaKimId, slides, publishFn }, process.env.VERIFY_RECORD)
}

/** With VERIFY_RECORD=<dir>, films the main journey at a viewer's pace for the PR: calendar.mp4 and calendar.gif. */
async function record({ page, base, brandId, studioId, slides, publishFn }: Ids, dir: string) {
  await fetch(`http://localhost:${FAKE_META_PORT}/__fake/instagram/fail-carousel`, { method: 'POST' })
  const jobId = crypto.randomUUID()
  await publishFn('publishPost', { postId: crypto.randomUUID(), brandId, mediaIds: slides, caption: 'Burnt butter, take two', targets: [{ accountId: studioId, jobId, settings: {} }] })
  await until('the filmed post to fail', () => (d1Rows(`select status from publish_job where id = '${jobId}'`)[0]?.status === 'failed' ? true : null), 60_000)
  const size = { width: 1280, height: 800 }
  const context = await page.context().browser()!.newContext({ storageState: await page.context().storageState(), viewport: size, recordVideo: { dir, size } })
  const film = await context.newPage()
  const pause = () => film.waitForTimeout(1200)
  await film.goto(`${base}/calendar`)
  await hydrated(film, 'main a')
  await pause()
  await film.getByRole('navigation', { name: 'Range' }).getByRole('link', { name: 'Week' }).click()
  await pause()
  await film.getByRole('navigation', { name: 'View' }).getByRole('link', { name: 'List' }).click()
  await pause()
  await pickOption(film.getByRole('main'), 'Status', "Didn't post")
  await pause()
  await film.keyboard.press('Escape')
  await film.getByRole('main').getByRole('button', { name: /Burnt butter, take two/ }).click()
  await pause()
  await film.getByRole('dialog').getByRole('button', { name: 'Try again' }).click()
  await film.getByRole('dialog').getByRole('link', { name: 'View post ↗' }).waitFor({ timeout: 60_000 })
  await film.waitForTimeout(2000)
  const video = film.video()!
  await context.close()
  const mp4 = join(dir, 'calendar.mp4')
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', await video.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4])
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', 'fps=8,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer', join(dir, 'calendar.gif')])
  ok(`filmed the calendar journey to ${mp4}`)
}
