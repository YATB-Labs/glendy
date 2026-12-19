// The Uploads page (/uploads), as the creator drives it: upload three pictures, Glendy names the camera-named ones
// through the fake AI server's describe_image and keeps a file name that says something, rename in the detail sidebar,
// Download the original bytes, and the tray's Make a carousel with 3. Search and Delete use Vectorize, which has no local
// simulation, so they stay out of a local run (features/media-library.md).
import { readFileSync } from 'node:fs'
import type { Page } from 'playwright-core'
import { d1Rows, expectEqual, hydrated, ok, shots, until } from './verify-harness.ts'

const PICTURE = readFileSync('public/brand/glendy-1024.png')
const asset = (brandSql: string, fileName: string) => d1Rows(`select id, name, name_source as source from brand_asset where brand_id in (${brandSql}) and file_name = '${fileName}'`)[0]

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
  const download = page.waitForEvent('download')
  await detail.getByRole('link', { name: 'Download' }).click()
  const saved = await (await download).path()
  expectEqual('Download gives back the original bytes', Buffer.compare(readFileSync(saved), PICTURE), 0)
  await detail.getByRole('button', { name: 'Close' }).click()

  for (const label of ['Select Mascot hero', 'Select fall-moodboard', 'Select Blue mascot on white']) await grid.getByRole('checkbox', { name: label }).click()
  const tray = page.getByRole('region', { name: 'Selected uploads' })
  await shots(page, 'uploads-tray')
  await tray.getByRole('button', { name: 'Make a carousel with 3' }).click()
  await page.waitForURL(/\/carousels\/[^/]+\/[^/]+$/, { timeout: 30_000 })
  const carouselId = page.url().split('/').at(-1)!
  const doc = JSON.parse(String(d1Rows(`select doc from carousel where id = '${carouselId}'`)[0]?.doc)) as { slides: { layers: { type: string; w: number; h: number }[] }[] }
  expectEqual('the tray makes a 4:5 carousel of 3 slides, each one full-bleed photo (h in widths)', JSON.stringify(doc.slides.map((s) => s.layers.map((l) => [l.type, l.w, l.h]))), JSON.stringify([[['photo', 1, 1.25]], [['photo', 1, 1.25]], [['photo', 1, 1.25]]]))
  await page.goto(`${base}/uploads`)
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'In a carousel' }).click()
  const used = page.getByRole('list', { name: 'Your uploads' })
  const inCarousel = async () => Promise.all(['Mascot hero', 'fall-moodboard', 'Blue mascot on white'].map((n) => used.getByRole('button', { name: `Open ${n}`, exact: true }).count()))
  await until('the 3 tray uploads under In a carousel', async () => ((await inCarousel()).every((n) => n === 1) ? true : null))
  ok('the 3 tray uploads show under In a carousel')
}
