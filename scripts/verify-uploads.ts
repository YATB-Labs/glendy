// The Uploads page (/uploads), as the creator drives it: upload three pictures, Glendy names the camera-named ones
// through the fake AI server's describe_image and keeps a file name that says something, rename in the detail sidebar,
// Copy name and Copy ID from the ⋯ menu here and in the editor's panel (on a touch phone too), Download the original
// bytes, and the tray's Make a carousel with 3. Search and Delete use Vectorize, which has no local simulation, so they stay out of a local run (features/media-library.md).
import { readFileSync } from 'node:fs'
import type { Locator, Page } from 'playwright-core'
import { jpegSize } from '../src/lib/jpeg.ts'
import { d1Rows, expectEqual, hydrated, ok, pickOption, r2Object, shot, shots, until } from './verify-harness.ts'

const PICTURE = readFileSync('public/brand/glendy-1024.png')
const asset = (brandSql: string, fileName: string) => d1Rows(`select id, name, name_source as source from brand_asset where brand_id in (${brandSql}) and file_name = '${fileName}'`)[0]

/** Copies an upload's name and ID from its ⋯ menu in `list`, reads the clipboard back, and shows a refused copy as an error. */
async function verifyCopy(page: Page, list: Locator, where: string, name: string, id: string) {
  const more = list.getByRole('button', { name: `More for ${name}`, exact: true })
  const menu = page.getByRole('menu', { name, exact: true })
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  await more.click()
  await shot(page, `uploads-copy-menu-${where}`)
  for (const [item, text] of [['Copy name', name], ['Copy ID', id]]) {
    await menu.getByRole('menuitem', { name: item }).click()
    await menu.getByRole('menuitem', { name: 'Copied' }).waitFor()
    expectEqual(`${item} (${where}) puts it on the clipboard and says Copied`, await clipboard(), text)
    await shot(page, `uploads-${item.toLowerCase().replace(' ', '-')}-${where}`)
  }
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: () => Promise.reject(new Error('denied')) }))
  await menu.getByRole('menuitem', { name: 'Copy name' }).click()
  await menu.getByText('It didn’t copy.').waitFor()
  ok(`a refused copy (${where}) says so instead of Copied`)
  await shot(page, `uploads-copy-refused-${where}`)
  await page.evaluate(() => Reflect.deleteProperty(navigator.clipboard, 'writeText'))
  await page.keyboard.press('Escape')
}

export async function verifyUploadsPage({ page, base, brandSql }: { page: Page; base: string; brandSql: string }) {
  await page.goto(`${base}/uploads`)
  await hydrated(page, 'input[type=file]')
  const files = ['IMG_4821.png', 'fall-moodboard.png', 'IMG_4822.png']
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Upload files' }).click()
  await (await chooser).setFiles(files.map((name) => ({ name, mimeType: 'image/png', buffer: PICTURE })))
  const grid = page.getByRole('list', { name: 'Your uploads' })
  await until('Glendy to name both camera-named uploads', async () => ((await grid.getByRole('button', { name: 'Open Blue mascot on white' }).count()) === 2 ? true : null), 60_000)
  expectEqual(
    'Glendy names IMG_ files from the picture and keeps a file name that says what it shows',
    JSON.stringify(files.map((f) => asset(brandSql, f)).map((a) => [a?.name ?? null, a?.source ?? null])),
    JSON.stringify([['Blue mascot on white', 'generated'], [null, null], ['Blue mascot on white', 'generated']]),
  )
  await grid.getByRole('button', { name: 'Open fall-moodboard' }).waitFor()
  ok('the upload with a descriptive file name shows as fall-moodboard')

  await grid.getByRole('button', { name: 'Open Blue mascot on white' }).first().click()
  const detail = page.locator('aside').filter({ has: page.getByLabel('Name') })
  const name = detail.getByLabel('Name')
  // The tiles stay "analyzing" locally (indexing needs Vectorize), so the open sidebar shows the name Glendy gave.
  await shots(page, 'uploads-named')
  await name.fill('Mascot hero')
  await name.press('Enter')
  await until('the rename to save', () => (d1Rows(`select name_source from brand_asset where brand_id in (${brandSql}) and name = 'Mascot hero'`)[0]?.name_source === 'user' ? true : null))
  ok('renaming in the detail sidebar saves the name as the creator\'s')
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
  const heroId = String(d1Rows(`select id from brand_asset where brand_id in (${brandSql}) and name = 'Mascot hero'`)[0]?.id)
  await verifyCopy(page, grid, 'page', 'Mascot hero', heroId)
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await detail.getByRole('button', { name: 'Close' }).click()
  await verifyCopy(page, grid, 'phone', 'Mascot hero', heroId)
  await page.setViewportSize(size)
  await grid.getByRole('button', { name: 'Open Mascot hero' }).click()
  await detail.getByRole('button', { name: 'Open Mascot hero' }).click()
  const viewer = page.getByRole('dialog', { name: 'Mascot hero' })
  await until('the picture to load', () => viewer.getByRole('img').evaluate((i: HTMLImageElement) => (i.naturalWidth === 1024 ? true : null)))
  await shot(page, 'uploads-full-screen')
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'detached' })
  expectEqual('the picture opens full screen, and Escape leaves the sidebar open', await detail.count(), 1)
  const download = page.waitForEvent('download')
  await detail.getByRole('link', { name: 'Download' }).click()
  const saved = await (await download).path()
  expectEqual('Download gives back the original bytes', Buffer.compare(readFileSync(saved), PICTURE), 0)
  await detail.getByRole('button', { name: 'Close' }).click()

  for (const label of ['Select Mascot hero', 'Select fall-moodboard', 'Select Blue mascot on white']) await grid.getByRole('checkbox', { name: label }).click()
  const tray = page.getByRole('region', { name: 'Selected uploads' })
  await shots(page, 'uploads-tray')
  await pickOption(tray, 'Slide shape', 'Custom size')
  const custom = page.getByRole('dialog', { name: 'Custom size' })
  await custom.getByLabel('Width (px)').fill('1200')
  await custom.getByLabel('Height (px)').fill('1200')
  await custom.getByRole('button', { name: 'Use this size' }).click()
  await shots(page, 'uploads-tray-custom-size')
  await tray.getByRole('button', { name: 'Make a carousel with 3' }).click()
  await page.waitForURL(/\/carousels\/[^/]+\/[^/]+$/, { timeout: 30_000 })
  const carouselId = page.url().split('/').at(-1)!
  const doc = JSON.parse(String(d1Rows(`select doc from carousel where id = '${carouselId}'`)[0]?.doc)) as { aspect: string; slides: { layers: { type: string; w: number; h: number }[] }[] }
  expectEqual('the tray makes a 1200 × 1200 carousel of 3 slides, each one full-bleed photo (h in widths)', JSON.stringify([doc.aspect, ...doc.slides.map((s) => s.layers.map((l) => [l.type, l.w, l.h]))]), JSON.stringify(['1200x1200', [['photo', 1, 1]], [['photo', 1, 1]], [['photo', 1, 1]]]))
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  const share = page.getByRole('dialog')
  const zipped = page.waitForEvent('download', { timeout: 120_000 })
  await share.getByRole('button', { name: 'Download 3 slides (.zip)' }).click()
  await zipped
  const exported = d1Rows(`select i.r2_key as key from carousel_export_image i join carousel_export e on e.id = i.export_id where e.carousel_id = '${carouselId}' order by i.ordinal`)
  expectEqual(
    'its three slides export as 1200 × 1200 JPEGs',
    exported
      .map((i) => jpegSize(r2Object(String(i.key))))
      .map((size) => `${size?.width}x${size?.height}`)
      .join(' '),
    '1200x1200 1200x1200 1200x1200',
  )
  await share.getByRole('button', { name: 'Close' }).click()
  await share.waitFor({ state: 'detached' })
  await page.getByRole('navigation', { name: 'Editor tools' }).getByRole('button', { name: 'Uploads' }).click()
  await verifyCopy(page, page.getByRole('list', { name: 'Your uploads' }), 'editor', 'Mascot hero', heroId)
  const phone = await page.context().browser()!.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'], storageState: await page.context().storageState() })
  const touch = await phone.newPage()
  await touch.goto(page.url())
  await touch.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name: 'Uploads' }).click()
  const touchList = touch.getByRole('list', { name: 'Your uploads' })
  const more = touchList.getByRole('button', { name: 'More for Mascot hero', exact: true })
  expectEqual('a touch screen shows the ⋯ button without a hover', await more.evaluate((b) => getComputedStyle(b).opacity), '1')
  await verifyCopy(touch, touchList, 'editor-phone', 'Mascot hero', heroId)
  await phone.close()
  await page.goto(`${base}/uploads`)
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'In a carousel' }).click()
  const used = page.getByRole('list', { name: 'Your uploads' })
  const inCarousel = async () => Promise.all(['Mascot hero', 'fall-moodboard', 'Blue mascot on white'].map((n) => used.getByRole('button', { name: `Open ${n}`, exact: true }).count()))
  await until('the 3 tray uploads under In a carousel', async () => ((await inCarousel()).every((n) => n === 1) ? true : null))
  ok('the 3 tray uploads show under In a carousel')
}
