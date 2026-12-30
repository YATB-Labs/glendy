import { spawn } from 'node:child_process'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { STARTER_STYLES } from '../src/server/styles/starter-catalog.ts'
import { startFakeApify } from './fake-apify.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { checksPassed, codeSentTo, d1Rows, expectEqual, hydrated, ok, r2Keys, r2Object, submitWhenTurnstileReady, pickOption, until, finishWelcomeStory } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

// Its own port and a fresh copy of the migrated, seeded state (starter slides included), on the fake .dev.vars.
const PORT = process.env.VERIFY_PORT ?? '3151'
const BASE = `http://localhost:${PORT}`
installFakeDevVarsForVerify(BASE)
process.env.VERIFY_STATE ??= freshState(Date.now())
const run = Date.now()
const MEDIA = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `styles-${run}`)
const user = { email: `styles+${run}@example.com`, password: 'verify-password-123', name: 'Style Person' }

rmSync(MEDIA, { recursive: true, force: true })
mkdirSync(join(MEDIA, 'fixtures'), { recursive: true })

let serverLog = ''
const config = process.env.VERIFY_VITE_CONFIG ? ['--config', process.env.VERIFY_VITE_CONFIG] : []
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort', ...config], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1' } })
server.stdout.on('data', (d: Buffer) => (serverLog += d.toString()))
server.stderr.on('data', (d: Buffer) => (serverLog += d.toString()))

let shotCount = 0
async function shot(page: Page, name: string) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const file = `${String(++shotCount).padStart(2, '0')}-${name}.png`
  await page.screenshot({ path: join(MEDIA, file), fullPage: true })
}

const sql = (value: string) => `'${value.replaceAll("'", "''")}'`

function brandOf(email: string) {
  const [row] = d1Rows(`select b.id from brand b join user u on u.id = b.owner_user_id where u.email = ${sql(email)}`)
  return String(row.id)
}

const stylesIn = (brandId: string) =>
  d1Rows(`select id, title, instructions from carousel_style where brand_id = ${sql(brandId)} order by updated_at desc`) as { id: string; title: string; instructions: string }[]

const imagesOf = (styleId: string) =>
  d1Rows(
    `select id, ordinal, file_name as fileName, content_type as contentType, size_bytes as sizeBytes, width, height, r2_key as r2Key from carousel_style_image where style_id = ${sql(styleId)} order by ordinal`,
  ) as { id: string; ordinal: number; fileName: string; contentType: string; sizeBytes: number; width: number; height: number; r2Key: string }[]

async function shownOrder(page: Page, styleId: string) {
  const ids = await page.locator('li[data-tile]').evaluateAll((els) => els.map((el) => el.getAttribute('data-tile')))
  const names = new Map(imagesOf(styleId).map((i) => [i.id, i.fileName]))
  return ids.map((id) => names.get(id ?? '') ?? `unsaved:${id}`).join(' ')
}

const savedOrder = (styleId: string) => imagesOf(styleId).map((i) => `${i.ordinal}:${i.fileName}`).join(' ')

async function saved(page: Page) {
  await page.locator('[data-save="saved"]').waitFor()
}

async function makeFixtures(browser: Browser) {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } })
  const slide = async (bg: string, fg: string, words: string) => {
    await page.setContent(
      `<body style="margin:0;width:1080px;height:1350px;background:${bg};color:${fg};font:800 120px/1.05 system-ui;display:flex;align-items:flex-start;padding:110px;box-sizing:border-box">${words}</body>`,
    )
  }
  await slide('#fef3c7', '#c2410c', 'why is my sourdough flat?')
  const png = await page.screenshot({ type: 'png' })
  await slide('#18181b', '#fde047', 'stop posting daily')
  const jpeg = await page.screenshot({ type: 'jpeg', quality: 85 })
  const webp = Buffer.from(
    await page.evaluate(async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 1080, height: 1350 })
      const c = canvas.getContext('2d')!
      c.fillStyle = '#ede9fe'
      c.fillRect(0, 0, 1080, 1350)
      c.fillStyle = '#6d28d9'
      c.font = '800 120px system-ui'
      c.fillText('a slow sunday', 110, 260)
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/webp', 0.9))
      return [...new Uint8Array(await blob.arrayBuffer())]
    }),
  )
  await page.close()
  const gif = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64')
  const files = {
    png: { name: 'sourdough.png', mimeType: 'image/png', buffer: png },
    jpeg: { name: 'hot-take.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    webp: { name: 'diary.webp', mimeType: 'image/webp', buffer: webp },
    gif: { name: 'party.gif', mimeType: 'image/gif', buffer: gif },
    huge: { name: 'whole-deck.png', mimeType: 'image/png', buffer: Buffer.alloc(12 * 1024 * 1024, 7) },
  }
  for (const f of Object.values(files)) writeFileSync(join(MEDIA, 'fixtures', f.name), f.buffer)
  expectEqual('fixture WebP is a real WebP', webp.subarray(8, 12).toString(), 'WEBP')
  return files
}
type Fixture = Awaited<ReturnType<typeof makeFixtures>>['png']

async function dropFiles(page: Page, files: Fixture[]) {
  const payload = files.map((f) => ({ name: f.name, type: f.mimeType, bytes: [...f.buffer] }))
  await page.evaluate((list) => {
    const data = new DataTransfer()
    for (const f of list) data.items.add(new File([new Uint8Array(f.bytes)], f.name, { type: f.type }))
    const target = document.querySelector('main') ?? document.body
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: data }))
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
  }, payload)
}

/** Calls an export of the styles server functions from the page, as a headless client would: the client build of
 *  that module calls the Worker over RPC. */
const serverFn = <T>(page: Page, name: string, data: unknown) =>
  page.evaluate(async ([fn, input]) => {
    const path = '/src/server/styles/functions.ts'
    const fns = (await import(/* @vite-ignore */ path)) as Record<string, (arg: { data: unknown }) => Promise<unknown>>
    return fns[fn]({ data: input })
  }, [name, data] as const) as Promise<T>

const STARTERS = ['Split-Screen Podcast', 'Editorial Photo Guide', 'Editorial Spotlight', 'Scrapbook Editorial', 'Clean White Breakdown']
const startersIn = (brandId: string) =>
  d1Rows(`select title, starter_slug as slug, (select count(*) from carousel_style_image i where i.style_id = carousel_style.id) as slides from carousel_style where brand_id = ${sql(brandId)} order by updated_at desc`) as { title: string; slug: string | null; slides: number }[]
const cardTitles = (page: Page) => page.locator('main > ul > li a > span.font-medium').allInnerTexts()
const shelf = (page: Page) => page.getByRole('region', { name: 'Starter styles' })
const imagesLoaded = (scope: ReturnType<Page['locator']>, n: number) =>
  until(`${n} images load`, () => scope.locator('img').evaluateAll((imgs, want) => (imgs.length === want && imgs.every((i) => i instanceof HTMLImageElement && i.complete && i.naturalWidth > 0)) || null, n))

/** A new brand starts with Glendy's five starter styles; deleting one offers it back, and adding it restores it. */
async function starters(page: Page, brandId: string) {
  console.log('\nStarter styles')
  await page.goto(`${BASE}/styles`)
  await hydrated(page, 'main')
  expectEqual('D1 seeded the five starters, each with its slug and slides', JSON.stringify(startersIn(brandId)), JSON.stringify([
    { title: 'Split-Screen Podcast', slug: 'split-dialogue', slides: 6 },
    { title: 'Editorial Photo Guide', slug: 'editorial-guide', slides: 8 },
    { title: 'Editorial Spotlight', slug: 'editorial-spotlight', slides: 9 },
    { title: 'Scrapbook Editorial', slug: 'scrapbook-editorial', slides: 8 },
    { title: 'Clean White Breakdown', slug: 'clean-breakdown', slides: 8 },
  ]))
  expectEqual('the library shows them in catalog order', (await cardTitles(page)).join(' | '), STARTERS.join(' | '))
  await imagesLoaded(page.locator('main > ul'), 15)
  ok('every card fans three starter slides')
  expectEqual('an untouched starter says it came from glendy', await page.getByText('6 slides · glendy starter').count(), 1)
  expectEqual('nothing is offered while the brand has every starter', await shelf(page).count(), 0)
  expectEqual('R2 holds the shared copy of every starter slide the draft model reads (npm run starters:r2)', r2Keys('starter-styles/').length, 39)
  await shot(page, 'desktop-starters')

  await page.getByRole('link', { name: /Split-Screen Podcast/ }).click()
  await hydrated(page, '#style-title')
  expectEqual("the podcast starter's editor shows its catalog instructions", await page.getByRole('textbox', { name: 'Instructions' }).inputValue(), STARTER_STYLES[0].instructions)
  await imagesLoaded(page.locator('ul:has(li[data-tile])'), 6)
  await shot(page, 'desktop-podcast-starter')
  await page.goto(`${BASE}/styles`)
  await hydrated(page, 'main')

  await page.getByRole('link', { name: /Editorial Spotlight/ }).click()
  await hydrated(page, '#style-title')
  const styleId = new URL(page.url()).pathname.split('/').at(-1)!
  await imagesLoaded(page.locator('ul:has(li[data-tile])'), 9)
  const [first] = imagesOf(styleId)
  const redirect = await page.request.get(`${BASE}/api/styles/${styleId}/images/${first.id}`, { maxRedirects: 0 })
  expectEqual('a starter slide redirects to its shared copy', `${redirect.status()} ${redirect.headers().location}`, `302 ${BASE}/starter-styles/editorial-spotlight/v3/slide-01.jpg`)
  await shot(page, 'desktop-starter-editor')
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByText('Delete “Editorial Spotlight”?').waitFor()
  expectEqual('the confirmation says a starter can be added back', await dialog.getByText('you can add it back anytime from Starter styles', { exact: false }).count(), 1)
  await shot(page, 'desktop-starter-delete')
  await dialog.getByRole('button', { name: 'Delete style' }).click()
  await page.waitForURL(`${BASE}/styles`)
  await shelf(page).waitFor()
  expectEqual('the shelf offers just the deleted starter', await shelf(page).getByRole('button', { name: /^Add .* to your styles$/ }).allInnerTexts().then((t) => t.length), 1)
  await shelf(page).getByRole('button', { name: 'Add Editorial Spotlight to your styles' }).waitFor()
  expectEqual('no Add all for a single starter', await shelf(page).getByRole('button', { name: /Add all/ }).count(), 0)
  await imagesLoaded(shelf(page), 3)
  expectEqual('D1 dropped the style and its slides', `${startersIn(brandId).length} ${imagesOf(styleId).length}`, '4 0')
  await shot(page, 'desktop-starter-offered')

  await shelf(page).getByRole('button', { name: 'Add Editorial Spotlight to your styles' }).click()
  await shelf(page).waitFor({ state: 'detached' })
  const back = page.getByRole('link', { name: /Editorial Spotlight/ })
  await back.getByText('Just added · make it yours').waitFor()
  expectEqual('it comes back first in the library', (await cardTitles(page))[0], 'Editorial Spotlight')
  expectEqual('D1 restored it with its slug and all 9 slides', JSON.stringify(startersIn(brandId)[0]), JSON.stringify({ title: 'Editorial Spotlight', slug: 'editorial-spotlight', slides: 9 }))
  await imagesLoaded(back, 3)
  await shot(page, 'desktop-starter-restored')
  console.log('\nDelete from the card menu')
  await page.getByRole('button', { name: 'More for Scrapbook Editorial' }).click()
  await page.getByRole('menu', { name: 'Scrapbook Editorial' }).getByRole('menuitem', { name: 'Edit style' }).waitFor()
  await shot(page, 'desktop-card-menu')
  await page.getByRole('menuitem', { name: 'Delete style…' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Delete “Scrapbook Editorial”?' })
  await confirm.getByText('you can add it back anytime from Starter styles', { exact: false }).waitFor()
  expectEqual('the confirmation takes focus on Keep it', await page.evaluate(() => document.activeElement?.textContent), 'Keep it')
  await shot(page, 'desktop-card-menu-confirm')
  await page.keyboard.press('Escape')
  expectEqual('Escape closes it and keeps the style', `${await confirm.count()} ${startersIn(brandId).length}`, '0 5')
  await page.getByRole('button', { name: 'More for Scrapbook Editorial' }).click()
  await page.getByRole('menuitem', { name: 'Delete style…' }).click()
  await confirm.getByRole('button', { name: 'Delete style' }).click()
  await shelf(page).getByRole('button', { name: 'Add Scrapbook Editorial to your styles' }).waitFor()
  expectEqual('the card is gone without leaving the library, and the shelf offers it back', `${(await cardTitles(page)).includes('Scrapbook Editorial')} ${page.url()}`, `false ${BASE}/styles`)
  expectEqual('D1 dropped it', startersIn(brandId).some((r) => r.slug === 'scrapbook-editorial'), false)
  await shot(page, 'desktop-card-menu-deleted')
  await shelf(page).getByRole('button', { name: 'Add Scrapbook Editorial to your styles' }).click()
  await shelf(page).waitFor({ state: 'detached' })

  const twice = await serverFn<{ ok: boolean; styleIds: string[] }>(page, 'addStarters', { slugs: ['editorial-spotlight'] })
  expectEqual('adding a starter the brand has is a no-op', `${twice.ok} ${twice.styleIds.length} ${startersIn(brandId).length}`, 'true 0 5')

  for (const { id } of stylesIn(brandId)) await serverFn(page, 'removeStyle', { styleId: id })
  await page.reload()
  await page.getByRole('heading', { name: 'What’s your style?' }).waitFor()
  expectEqual('an empty library offers all five starters', (await shelf(page).getByRole('button', { name: /to your styles$/ }).count()), 5)
  await shelf(page).getByRole('button', { name: 'Add all 5' }).waitFor()
  await imagesLoaded(shelf(page), 15)
  await shot(page, 'desktop-starters-empty')
}

async function signUp(page: Page) {
  await page.goto(`${BASE}/signup`)
  await page.getByLabel('Email').fill(user.email)
  await page.getByLabel('Password').fill(user.password)
  const since = serverLog.length
  await submitWhenTurnstileReady(page, 'Create account')
  await page.getByText('Check your email').waitFor()
  await page.getByLabel('Code').fill(await codeSentTo(() => serverLog, user.email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await finishWelcomeStory(page, BASE)
  await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill(user.name)
  await page.getByRole('radio', { name: /Myself/ }).check()
  await pickOption(page, 'How did you hear about Glendy?', 'A friend or colleague')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill(`${user.name} Studio`)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/connect`)
  d1Rows(`update profile set onboarding_completed_at = ${Date.now()} where user_id = (select id from user where email = ${sql(user.email)})`)
  ok(`signed up ${user.email} and finished onboarding`)
}

async function recorded(browser: Browser, name: string, options: Parameters<Browser['newContext']>[0], journey: (page: Page, context: BrowserContext) => Promise<void>) {
  const dir = join(MEDIA, `video-${name}`)
  const context = await browser.newContext({ ...options, recordVideo: { dir, size: options?.viewport ?? undefined } })
  const page = await context.newPage()
  try {
    await journey(page, context)
  } finally {
    const video = page.video()
    await context.close()
    if (video) renameSync(await video.path(), join(MEDIA, `${name}.webm`))
    rmSync(dir, { recursive: true, force: true })
  }
  return context
}

async function desktop(browser: Browser, files: Awaited<ReturnType<typeof makeFixtures>>) {
  let session: Awaited<ReturnType<BrowserContext['storageState']>> | undefined
  await recorded(browser, 'desktop', { viewport: { width: 1280, height: 860 } }, async (page, context) => {
    await signUp(page)
    const brandId = brandOf(user.email)
    await starters(page, brandId)

    console.log('\nEmpty state')
    await page.goto(`${BASE}/styles`)
    await page.getByRole('heading', { name: 'What’s your style?' }).waitFor()
    await page.getByRole('link', { name: 'Carousel Styles', exact: true }).waitFor()
    expectEqual('the sidebar marks Carousel Styles as the current page', await page.getByRole('link', { name: 'Carousel Styles', exact: true }).getAttribute('aria-current'), 'page')
    expectEqual('D1 has no styles for the brand', stylesIn(brandId).length, 0)
    await shot(page, 'desktop-list-empty')

    console.log('\nCreate')
    await page.getByRole('link', { name: 'New style' }).click()
    await page.waitForURL(`${BASE}/styles/new`)
    await page.getByText('Starts saving once you add something').waitFor()
    await hydrated(page, '#style-title')
    await shot(page, 'desktop-new')
    expectEqual('opening New style creates nothing', stylesIn(brandId).length, 0)
    await page.locator('#style-title').pressSequentially('Cozy explainer', { delay: 30 })
    await page.waitForURL(/\/styles\/[0-9a-f-]{36}$/)
    const styleId = new URL(page.url()).pathname.split('/').at(-1)!
    ok(`the first keystroke creates the style and the URL becomes /styles/${styleId}`)
    await saved(page)
    expectEqual('every keystroke made it into the field across the URL change', await page.locator('#style-title').inputValue(), 'Cozy explainer')
    const created = await until('the whole title in D1', () => (stylesIn(brandId)[0]?.title === 'Cozy explainer' ? stylesIn(brandId) : null), 5000).catch(() => stylesIn(brandId))
    expectEqual('D1 holds one style with the typed title', JSON.stringify(created), JSON.stringify([{ id: styleId, title: 'Cozy explainer', instructions: '' }]))
    await page.goBack()
    await page.waitForURL(`${BASE}/styles`)
    ok('Back skips /styles/new, which the style replaced in history')
    await page.goForward()
    await page.waitForURL(`${BASE}/styles/${styleId}`)
    await hydrated(page, '#style-title')

    console.log('\nUpload')
    await page.getByLabel('Choose files').setInputFiles([files.png, files.jpeg])
    await until('two uploaded tiles', async () => ((await page.locator('li[data-tile]').count()) === 2 && (await page.getByRole('progressbar').count()) === 0 ? true : null))
    await saved(page)
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 50, downloadThroughput: -1, uploadThroughput: 60 * 1024 })
    await dropFiles(page, [files.webp])
    await page.getByRole('progressbar', { name: 'Uploading slide 3' }).waitFor()
    await shot(page, 'desktop-uploading')
    ok('a dropped file gets its tile right away, with a progress bar')
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await until('three uploaded tiles', async () => ((await page.getByRole('progressbar').count()) === 0 ? true : null), 60_000)
    await saved(page)
    expectEqual('3 tiles are shown', await page.locator('li[data-tile]').count(), 3)
    expectEqual('the count reads 3 of 20', await page.getByText('3 of 20').count(), 1)
    expectEqual('D1 holds the three images in upload order', savedOrder(styleId), '0:sourdough.png 1:hot-take.jpg 2:diary.webp')
    const images = imagesOf(styleId)
    expectEqual(
      'D1 reads each size and type from the file header',
      images.map((i) => `${i.contentType} ${i.width}x${i.height}`).join(', '),
      'image/png 1080x1350, image/jpeg 1080x1350, image/webp 1080x1350',
    )
    expectEqual('R2 holds the three objects under the style prefix', r2Keys(`brands/${brandId}/styles/${styleId}/`).sort().join(' '), images.map((i) => i.r2Key).sort().join(' '))
    expectEqual('R2 holds the PNG byte for byte', r2Object(images[0].r2Key).equals(files.png.buffer), true)
    expectEqual('the Cover pill is on the first tile', await page.locator('li[data-tile]').first().getByText('Cover').count(), 1)
    await shot(page, 'desktop-edit')

    console.log('\nReorder')
    const tile = (n: number) => page.locator('li[data-tile]').nth(n)
    const from = (await tile(2).boundingBox())!
    const to = (await tile(0).boundingBox())!
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(from.x + from.width / 2 - 20, from.y + from.height / 2, { steps: 4 })
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 })
    await shot(page, 'desktop-reorder')
    await page.mouse.up()
    await saved(page)
    expectEqual('dragging the third tile to the front shows it first', await shownOrder(page, styleId), 'diary.webp sourdough.png hot-take.jpg')
    expectEqual('D1 saved the dragged order', savedOrder(styleId), '0:diary.webp 1:sourdough.png 2:hot-take.jpg')
    expectEqual('there are no Earlier or Later buttons', await page.getByRole('button', { name: /Earlier|Later/ }).count(), 0)
    const first = (await tile(0).boundingBox())!
    const last = (await tile(2).boundingBox())!
    await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
    await page.mouse.down()
    await page.mouse.move(first.x + first.width / 2 + 20, first.y + first.height / 2, { steps: 4 })
    await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2, { steps: 16 })
    await shot(page, 'desktop-reorder-again')
    await page.mouse.up()
    await saved(page)
    expectEqual('dragging the cover to the end shows it last', await shownOrder(page, styleId), 'sourdough.png hot-take.jpg diary.webp')
    expectEqual('D1 saved the second drag', savedOrder(styleId), '0:sourdough.png 1:hot-take.jpg 2:diary.webp')
    const diaryId = imagesOf(styleId)[2].id
    await page.locator(`li[data-tile="${diaryId}"]`).focus()
    await page.keyboard.press('ArrowLeft')
    await saved(page)
    expectEqual('ArrowLeft on a focused slide moves it one place back', await shownOrder(page, styleId), 'sourdough.png diary.webp hot-take.jpg')
    expectEqual('D1 saved the arrow-key order', savedOrder(styleId), '0:sourdough.png 1:diary.webp 2:hot-take.jpg')
    expectEqual('focus follows the moved slide', await page.evaluate(() => document.activeElement?.getAttribute('data-tile')), diaryId)

    console.log('\nInstructions')
    const brief = 'Talk like a friend texting you.\n\nOne idea per slide, text in the top third.'
    await page.getByRole('textbox', { name: 'Instructions' }).fill(brief)
    await page.getByText('Saving…').waitFor()
    await saved(page)
    expectEqual('D1 saved the instructions with their line breaks', stylesIn(brandId)[0].instructions, brief)
    expectEqual('the title was left alone', stylesIn(brandId)[0].title, 'Cozy explainer')

    console.log('\nReload')
    await page.reload()
    await hydrated(page, '#style-title')
    expectEqual('the title persisted', await page.locator('#style-title').inputValue(), 'Cozy explainer')
    expectEqual('the instructions persisted', await page.getByRole('textbox', { name: 'Instructions' }).inputValue(), brief)
    expectEqual('the slides persisted in order', await shownOrder(page, styleId), 'sourdough.png diary.webp hot-take.jpg')
    await until('every slide image loads from the image route', () =>
      page.locator('li[data-tile] img').evaluateAll((imgs) => imgs.every((i) => i instanceof HTMLImageElement && i.complete && i.naturalWidth === 1080) || null),
    )
    ok('every slide image loads from /api/styles/$styleId/images/$imageId at 1080px')
    const served = await page.evaluate(async (url) => {
      const res = await fetch(url)
      return `${res.status} ${res.headers.get('content-type')} ${res.headers.get('cache-control')}`
    }, `/api/styles/${styleId}/images/${images[0].id}`)
    expectEqual('the image route serves the owner a private, cached image', served, '200 image/png private, max-age=31536000, immutable')
    expectEqual('the image route refuses a signed-out request', (await fetch(`${BASE}/api/styles/${styleId}/images/${images[0].id}`)).status, 404)

    console.log('\nRefusals')
    await page.getByLabel('Add slides').setInputFiles([files.gif, files.huge])
    const alert = page.getByRole('alert')
    await alert.waitFor()
    expectEqual(
      'the alert lists each refused file in the design copy',
      (await alert.innerText()).replace(/\s+/g, ' ').trim(),
      '2 files didn’t make it in party.gif: glendy reads JPEG, PNG and WebP. Export it as a JPEG and drop it again. whole-deck.png is 12 MB. The limit is 10 MB a slide.',
    )
    await shot(page, 'desktop-errors')
    expectEqual('nothing refused reached D1', imagesOf(styleId).length, 3)
    const refused = await page.evaluate(async (url) => {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'image/gif', 'x-file-name': 'sneaky.gif' }, body: new Uint8Array([71, 73, 70, 56, 57, 97]) })
      return `${res.status} ${await res.text()}`
    }, `/api/styles/${styleId}/images/${crypto.randomUUID()}`)
    expectEqual('the upload route refuses a GIF the client did not stop', refused, '415 {"error":"unsupported_type"}')
    const oversized = await page.evaluate(async (url) => {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'image/png' }, body: new Uint8Array(10 * 1024 * 1024 + 1) })
      return `${res.status} ${await res.text()}`
    }, `/api/styles/${styleId}/images/${crypto.randomUUID()}`)
    expectEqual('the upload route refuses a body over 10 MB', oversized, '413 {"error":"too_large"}')
    expectEqual('R2 still holds three objects', r2Keys(`brands/${brandId}/styles/${styleId}/`).length, 3)

    console.log('\nRemove')
    const doomed = imagesOf(styleId)[1]
    await tile(1).hover()
    await page.getByRole('button', { name: 'Remove slide 2' }).click()
    await saved(page)
    expectEqual('the tile is gone', await page.locator('li[data-tile]').count(), 2)
    expectEqual('D1 removed it and closed the gap', savedOrder(styleId), '0:sourdough.png 1:hot-take.jpg')
    expectEqual('R2 deleted its object', r2Keys(`brands/${brandId}/styles/${styleId}/`).includes(doomed.r2Key), false)

    console.log('\nLibrary')
    await page.getByRole('main').getByRole('link', { name: 'Carousel Styles' }).click()
    await page.waitForURL(`${BASE}/styles`)
    const card = page.getByRole('link', { name: /Cozy explainer/ })
    await card.waitFor()
    expectEqual('the card shows the count and when it was edited', await card.getByText('2 slides · edited just now').count(), 1)
    expectEqual('the card starts the instructions', await card.getByText(/Talk like a friend texting you/).count(), 1)
    await until('the fan images load', () => card.locator('img').evaluateAll((imgs) => (imgs.length === 2 && imgs.every((i) => i instanceof HTMLImageElement && i.naturalWidth > 0)) || null))
    ok('the card fans its two slides')
    await card.hover()
    await shot(page, 'desktop-list')

    console.log('\nDelete')
    await card.click()
    await page.waitForURL(`${BASE}/styles/${styleId}`)
    await hydrated(page, '#style-title')
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByText('Delete “Cozy explainer”?').waitFor()
    expectEqual('the confirmation counts the slides', await dialog.getByText('Its 2 reference slides and instructions go with it.', { exact: false }).count(), 1)
    await shot(page, 'desktop-delete')
    await dialog.getByRole('button', { name: 'Keep it' }).click()
    expectEqual('Keep it closes the confirmation and keeps the style', `${await dialog.count()} ${stylesIn(brandId).length}`, '0 1')
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete style' }).click()
    await page.waitForURL(`${BASE}/styles`)
    await page.getByRole('heading', { name: 'What’s your style?' }).waitFor()
    ok('Delete style returns to the empty library')
    expectEqual('D1 has no style and no images left', `${stylesIn(brandId).length} ${imagesOf(styleId).length}`, '0 0')
    expectEqual('R2 has nothing under the style prefix', r2Keys(`brands/${brandId}/styles/${styleId}/`).length, 0)
    await page.goto(`${BASE}/styles/${styleId}`)
    await page.getByText('This style was deleted.').waitFor()
    ok('the deleted style’s URL says it was deleted')
    await shot(page, 'desktop-deleted')

    console.log('\nLeaving /styles/new untouched')
    await page.goto(`${BASE}/styles/new`)
    await hydrated(page, '#style-title')
    await page.goto(`${BASE}/styles`)
    await page.getByRole('heading', { name: 'What’s your style?' }).waitFor()
    expectEqual('an untouched /styles/new leaves no row behind', stylesIn(brandId).length, 0)
    session = await context.storageState()
  })
  return session
}

async function phone(browser: Browser, files: Awaited<ReturnType<typeof makeFixtures>>, storageState: Awaited<ReturnType<BrowserContext['storageState']>>) {
  await recorded(browser, 'phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, storageState }, async (page) => {
    const brandId = brandOf(user.email)
    console.log('\nPhone (390x844)')
    await page.goto(`${BASE}/styles`)
    await page.getByRole('heading', { name: 'What’s your style?' }).waitFor()
    expectEqual('no sideways scroll at 390px', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await shot(page, 'phone-list-empty')
    await page.getByRole('link', { name: 'New style' }).tap()
    await page.waitForURL(`${BASE}/styles/new`)
    await hydrated(page, '#style-title')
    await shot(page, 'phone-new')
    await page.getByLabel('Choose files').setInputFiles([files.jpeg, files.webp])
    await page.waitForURL(/\/styles\/[0-9a-f-]{36}$/)
    const styleId = new URL(page.url()).pathname.split('/').at(-1)!
    ok('adding files first creates an untitled style')
    await until('two uploaded tiles', async () => ((await page.locator('li[data-tile]').count()) === 2 && (await page.getByRole('progressbar').count()) === 0 ? true : null), 60_000)
    await saved(page)
    expectEqual('D1 names it Untitled style and holds both images', `${stylesIn(brandId)[0]?.title} | ${savedOrder(styleId)}`, 'Untitled style | 0:hot-take.jpg 1:diary.webp')
    expectEqual('the title field stays empty with its placeholder', await page.locator('#style-title').inputValue(), '')
    expectEqual('the remove buttons are 44px touch targets', await page.getByRole('button', { name: 'Remove slide 1' }).evaluate((b) => b.getBoundingClientRect().width), 44)
    await page.locator('#style-title').fill('Bold hot takes')
    await page.getByRole('textbox', { name: 'Instructions' }).fill('Confident and a little spicy. Five words a slide.')
    await page.locator('#style-title').focus()
    await saved(page)
    expectEqual('D1 saved the phone edits', JSON.stringify(stylesIn(brandId).map(({ title, instructions }) => ({ title, instructions }))), JSON.stringify([{ title: 'Bold hot takes', instructions: 'Confident and a little spicy. Five words a slide.' }]))
    expectEqual('no sideways scroll on the editor', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await shot(page, 'phone-edit')
    await page.getByRole('main').getByRole('link', { name: 'Carousel Styles' }).tap()
    await page.getByRole('link', { name: /Bold hot takes/ }).waitFor()
    await shot(page, 'phone-list')
    await page.getByRole('link', { name: /Bold hot takes/ }).tap()
    await page.waitForURL(`${BASE}/styles/${styleId}`)
    await hydrated(page, '#style-title')
    await page.getByRole('button', { name: 'Delete', exact: true }).tap()
    await page.getByRole('alertdialog').waitFor()
    await shot(page, 'phone-delete')
    await page.getByRole('button', { name: 'Delete style' }).tap()
    await page.waitForURL(`${BASE}/styles`)
    await page.getByRole('heading', { name: 'What’s your style?' }).waitFor()
    expectEqual('D1 and R2 are empty again', `${stylesIn(brandId).length} ${r2Keys(`brands/${brandId}/styles/`).length}`, '0 0')
    await shot(page, 'phone-starters-offered')
    await shelf(page).getByRole('button', { name: 'Add all 5' }).tap()
    await shelf(page).waitFor({ state: 'detached' })
    expectEqual('Add all brings back every starter, in catalog order', (await cardTitles(page)).join(' | '), STARTERS.join(' | '))
    expectEqual('Add all outlines none of them', await page.getByText('Just added · make it yours').count(), 0)
    expectEqual('D1 holds the five starters again', startersIn(brandId).map((r) => r.slug).join(' '), 'split-dialogue editorial-guide editorial-spotlight scrapbook-editorial clean-breakdown')
    expectEqual('no sideways scroll with the starters', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await shot(page, 'phone-starters-restored')
  })
}

type Carousel = { postId: string; state: string; author: string | null; caption: string | null; errorCode: string | null; slides: { assetId: string }[] }

/** Inspiration carousels through their server functions, as a headless client would: the real Worker, the PROCESS
 *  Workflow, local D1 and R2, and the fake Apify server. */
async function inspiration(browser: Browser, storageState: Awaited<ReturnType<BrowserContext['storageState']>>) {
  const apify = await startFakeApify()
  const context = await browser.newContext({ storageState })
  const page = await context.newPage()
  try {
    console.log('\nInspiration carousels (server functions, fake Apify)')
    await page.goto(`${BASE}/styles`)
    await hydrated(page, 'main')
    const call = <T = { ok: boolean; error?: string; created?: boolean; carousel: Carousel }>(name: string, data: unknown) => serverFn<T>(page, name, data)
    const styleId = crypto.randomUUID()
    const otherId = crypto.randomUUID()
    await call('startStyle', { id: styleId, title: 'Listicle' })
    await call('startStyle', { id: otherId, title: 'Hot takes' })
    const carousels = async (id = styleId) => (await call<{ style: { inspirationCarousels: Carousel[] } }>('fetchStyle', { styleId: id })).style.inspirationCarousels
    const settled = (label: string, postId: string, state: string, id = styleId) =>
      until(label, async () => (await carousels(id)).find((c) => c.postId === postId && c.state === state) ?? null, 60_000)
    const hub = (platformPostId: string) =>
      d1Rows(`select id, process_status as status, process_attempt as attempt, media_type as type, scrape_run_id as runId, author_handle as author from post where platform_post_id = ${sql(platformPostId)}`) as {
        id: string
        status: string
        attempt: number
        type: string
        runId: string
        author: string
      }[]

    const photoId = `73${run}`
    const photo = `https://www.tiktok.com/@studio.notes/photo/${photoId}`
    const added = await call('addCarousel', { styleId, url: `${photo}?is_from_webapp=1` })
    expectEqual('adding a TikTok photo link links it and starts its download', `${added.ok} ${added.created} ${added.carousel.state} ${added.carousel.author}`, 'true true processing studio.notes')
    const ready = await settled('the photo post downloaded', added.carousel.postId, 'ready')
    expectEqual('it turns ready with both slides and the scraped caption', `${ready.slides.length} ${ready.caption}`, '2 Why your carousel needs one idea')
    const [post] = hub(photoId)
    expectEqual('D1 holds one hub post, processed as a carousel through one Apify run', `${hub(photoId).length} ${post.status} ${post.type} ${Boolean(post.runId)}`, '1 ready carousel true')
    expectEqual('R2 holds its 2 slides and cover under posts/', r2Keys(`posts/${post.id}/source/`).sort().join(' '), ['0-cover.png', '0-image.png', '1-image.png'].map((f) => `posts/${post.id}/source/${f}`).join(' '))
    const slide = await page.request.get(`${BASE}/api/styles/${styleId}/slides/${ready.slides[0].assetId}`)
    expectEqual('the slide route serves the slide to the style owner', `${slide.status()} ${slide.headers()['content-type']}`, '200 image/png')
    const stranger = await browser.newContext()
    expectEqual('and not without a session', (await stranger.request.get(`${BASE}/api/styles/${styleId}/slides/${ready.slides[0].assetId}`)).status(), 404)
    await stranger.close()

    const again = await call('addCarousel', { styleId, url: photo })
    const elsewhere = await call('addCarousel', { styleId: otherId, url: photo })
    expectEqual(
      'the same link again is one link, and another style gets it ready at once',
      `${again.created} ${(await carousels()).length} ${elsewhere.created} ${elsewhere.carousel.state}`,
      'false 1 true ready',
    )
    expectEqual('no second scrape: the hub post kept its one run and attempt', `${hub(photoId)[0].runId === post.runId} ${hub(photoId)[0].attempt}`, 'true 1')

    const video = await call('addCarousel', { styleId, url: `https://www.tiktok.com/@chef.marco/video/74${run}` })
    const notCarousel = await settled('the video scraped', video.carousel.postId, 'not_a_carousel')
    expectEqual('a video shows as not a carousel, without a download error', `${notCarousel.errorCode} ${hub(`74${run}`)[0].type}`, 'null video')

    const gone = await call('addCarousel', { styleId, url: `https://www.tiktok.com/@private.account/photo/75${run}` })
    const failed = await settled('the private post failed', gone.carousel.postId, 'failed')
    expectEqual("a private post fails with post_unavailable", failed.errorCode, 'post_unavailable')
    const retried = await call('retryCarousel', { styleId, postId: gone.carousel.postId })
    expectEqual('Try again starts a second attempt', `${retried.carousel.state} ${hub(`75${run}`)[0].attempt}`, 'processing 2')
    await settled('the retry failed again', gone.carousel.postId, 'failed')

    const insta = await call('addCarousel', { styleId, url: `https://www.instagram.com/p/C${run}/?img_index=2` })
    const igReady = await settled('the Instagram carousel downloaded', insta.carousel.postId, 'ready')
    expectEqual('an Instagram carousel turns ready with 3 slides and its author', `${igReady.slides.length} ${igReady.author}`, '3 daily.design.tips')

    expectEqual('a link to a profile is refused as unsupported', (await call('addCarousel', { styleId, url: 'https://www.tiktok.com/@studio.notes' })).error, 'unsupported_url')
    await call('removeCarousel', { styleId, postId: added.carousel.postId })
    expectEqual(
      'Remove unlinks the post from this style only, and the hub keeps it',
      `${(await carousels()).some((c) => c.postId === added.carousel.postId)} ${(await carousels(otherId)).length} ${hub(photoId).length}`,
      'false 1 1',
    )
  } finally {
    await context.close()
    apify.close()
  }
}

/** Design B on the style page: paste links, watch them download, try again, remove. Recorded at desktop width. */
async function inspirationUi(browser: Browser, storageState: Awaited<ReturnType<BrowserContext['storageState']>>) {
  const apify = await startFakeApify()
  try {
    await recorded(browser, 'inspiration', { viewport: { width: 1280, height: 900 }, storageState }, async (page) => {
      console.log('\nInspiration carousels on the style page (fake Apify)')
      const brandId = brandOf(user.email)
      const before = stylesIn(brandId).length
      await page.goto(`${BASE}/styles/new`)
      await hydrated(page, '#carousel-url')
      await page.getByRole('heading', { name: 'Inspiration carousels' }).waitFor()
      await page.getByRole('heading', { name: 'Inspiration images' }).waitFor()
      const card = (handle: string) => page.locator('li[data-carousel]').filter({ hasText: handle })
      const paste = async (url: string) => {
        await page.locator('#carousel-url').fill(url)
        await page.getByRole('button', { name: 'Add carousel' }).click()
      }

      await paste(`https://www.tiktok.com/@studio.notes/photo/76${run}`)
      await page.waitForURL(/\/styles\/[0-9a-f-]{36}$/)
      expectEqual('a link pasted on a new style creates the style first', stylesIn(brandId).length, before + 1)
      await card('@studio.notes').getByText('Downloading…', { exact: true }).waitFor()
      await shot(page, 'inspiration-downloading')
      await card('@studio.notes').getByText('2 slides', { exact: true }).waitFor({ timeout: 60_000 })
      await until('both slide images loaded', async () => {
        const loaded = await card('@studio.notes').locator('img').evaluateAll((imgs) => imgs.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length)
        return loaded === 2 || null
      })
      ok('the card polls to "2 slides" and shows both slides from the slide route')

      await card('@studio.notes').getByRole('button', { name: "View @studio.notes's carousel" }).click()
      const viewer = page.locator('dialog[open]')
      expectEqual('clicking the card opens the viewer with every slide', await viewer.locator('[aria-roledescription="slide"]').count(), 2)
      await viewer.getByRole('button', { name: 'Next slide' }).click()
      await until('the viewer moves to slide 2', () => viewer.getByRole('button', { name: 'Go to slide 2' }).getAttribute('aria-current').then((v) => v === 'true' || null))
      await shot(page, 'inspiration-viewer')
      await page.keyboard.press('Escape')
      await viewer.waitFor({ state: 'detached' })

      await paste(`https://www.tiktok.com/@chef.marco/video/77${run}`)
      await card('@chef.marco').getByText('Not a carousel', { exact: true }).waitFor({ timeout: 60_000 })
      await card('@chef.marco').getByText("That's a video, so it can't be an inspiration carousel.", { exact: false }).waitFor()
      ok('a video link says it is not a carousel, with what to link instead')

      await paste(`https://www.tiktok.com/@private.account/photo/78${run}`)
      await card('@private.account').getByText("Couldn't download", { exact: true }).waitFor({ timeout: 60_000 })
      await card('@private.account').getByText('This post is private or was deleted', { exact: false }).waitFor()
      await shot(page, 'inspiration-states')
      await card('@private.account').getByRole('button', { name: 'Try again' }).click()
      await card('@private.account').getByText('Downloading…', { exact: true }).waitFor()
      await card('@private.account').getByText("Couldn't download", { exact: true }).waitFor({ timeout: 60_000 })
      const [{ attempt }] = d1Rows(`select process_attempt as attempt from post where platform_post_id = '78${run}'`) as { attempt: number }[]
      expectEqual('Try again downloads the post again under a new attempt', attempt, 2)

      await paste('https://www.tiktok.com/@studio.notes')
      await page.getByRole('alert').filter({ hasText: 'Paste a link to one TikTok or Instagram post' }).waitFor()
      ok('a profile link is refused with what to paste instead')
      await shot(page, 'inspiration-bad-link')

      await card('@chef.marco').getByRole('button', { name: 'More for @chef.marco' }).click()
      await page.getByRole('menuitem', { name: 'Remove from style' }).click()
      await card('@chef.marco').waitFor({ state: 'detached' })
      expectEqual('Remove takes the card away; 2 links and 1 ready remain', await page.getByText('2 links · 1 ready').count(), 1)
      const styleId = new URL(page.url()).pathname.split('/').at(-1)!

      await page.setViewportSize({ width: 390, height: 844 })
      await page.reload()
      await hydrated(page, '#carousel-url')
      await card('@studio.notes').getByText('2 slides', { exact: true }).waitFor()
      expectEqual('no sideways scroll at 390 px', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await shot(page, 'phone-inspiration')
      d1Rows(`delete from carousel_style where id = ${sql(styleId)}`)
    })
  } finally {
    apify.close()
  }
}

async function main() {
  await until('dev server', async () => (await fetch(BASE).catch(() => null))?.ok || null, 90_000)
  console.log(`dev server up on ${BASE}`)
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const files = await makeFixtures(browser)
    const storageState = await desktop(browser, files)
    if (!storageState) throw new Error('the desktop journey kept no session')
    await phone(browser, files, storageState)
    await inspiration(browser, storageState)
    await inspirationUi(browser, storageState)
  } finally {
    await browser.close()
  }
  const errors = serverLog.split('\n').filter((line) => /\b(Error|TypeError|Uncaught)\b/.test(line))
  expectEqual('the dev server logged no errors', errors.join('\n'), '')
  console.log(`\nverify-styles passed: ${checksPassed()} checks. Media in ${MEDIA}`)
}

try {
  await main()
} catch (error) {
  console.error('\nFAILED:', error instanceof Error ? error.message : error)
  console.error('\nLast server output:\n', serverLog.slice(-3000))
  process.exitCode = 1
} finally {
  if (server.pid) process.kill(-server.pid)
  restoreDevVarsAfterVerify()
}
