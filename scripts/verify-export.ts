// Export and Remove captions for verify:flow (docs/design/carousel-editor.md, "Export and download" and "The Photo
// panel: Remove captions"), on the carousel the editor journey edited. Export renders in a local Chrome that stands in
// for Browser Run; Remove captions calls the fake AI server, which verify steers to be slow or to fail.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { EXPORT_SIZE, slidePhoto } from '../src/lib/carousel-doc.ts'
import { jpegSize } from '../src/lib/jpeg.ts'
import { FAKE_AI_PORT } from './fake-ai.ts'
import { type Doc, CAROUSEL_DOC, clock, d1Rows, expectEqual, ok, r2Keys, r2Object, shots, until } from './verify-harness.ts'

type Ids = { page: Page; base: string; boardId: string; carouselId: string }

const BEST_FOR = { '4:5': 'best for Instagram and Facebook', '1:1': 'best for square grids and Facebook', '9:16': 'best for TikTok photo posts and Stories' } as const
const fakeAi = (path: string) => fetch(`http://localhost:${FAKE_AI_PORT}${path}`, { method: 'POST' })

const size = (jpeg: Uint8Array) => {
  const found = jpegSize(jpeg)
  return found ? `${found.width}x${found.height}` : 'not a jpeg'
}

export async function verifyExportAndCaptions(check: Ids) {
  await check.page.goto(`${check.base}/carousels/${check.boardId}/${check.carouselId}`)
  await check.page.locator('[data-canvas]').waitFor()
  await verifyExport(check)
  await verifySaveAsStyle(check)
  await verifyCaptions(check)
}

async function verifyExport({ page, boardId, carouselId }: Ids) {
  const carousel = d1Rows(`select revision, ${CAROUSEL_DOC} as doc, brand_id as brandId from carousel where id = '${carouselId}'`)[0]
  const doc = JSON.parse(String(carousel.doc)) as Doc
  const [width, height] = EXPORT_SIZE[doc.aspect]
  const exports = () => d1Rows(`select id, revision, aspect, status from carousel_export where carousel_id = '${carouselId}' order by rowid`)
  const dir = mkdtempSync(join(tmpdir(), 'glendy-export-'))

  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const sheet = page.getByRole('dialog')
  expectEqual(
    'Export opens a sheet with every slide in order and the size for the shape',
    `${await sheet.getByRole('list', { name: 'Slides in order' }).getByRole('listitem').count()} ${await sheet.getByText(`${doc.aspect} · `).textContent()}`,
    `${doc.slides.length} ${doc.aspect} · ${width} × ${height} JPEG · ${BEST_FOR[doc.aspect]}`,
  )
  await shots(page, 'export-sheet')

  /** Presses Export and download and returns the zip the browser downloaded. */
  const exportAndDownload = async (name: string) => {
    const downloaded = page.waitForEvent('download', { timeout: 120_000 })
    await sheet.getByRole('button', { name: 'Export and download' }).click()
    const download = await downloaded
    const path = join(dir, name)
    await download.saveAs(path)
    return { path, filename: download.suggestedFilename(), bytes: readFileSync(path) }
  }
  const first = await exportAndDownload('first.zip')
  await sheet.getByRole('heading', { name: 'Your first carousel is ready' }).waitFor()
  const [row] = exports()
  expectEqual(
    "the zip downloads, named after the carousel, and the sheet celebrates the brand's first export",
    `${first.filename} ${await sheet.getByRole('link', { name: 'Download .zip' }).getAttribute('href')}`,
    `${doc.title.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'carousel'}.zip /api/exports/${String(row?.id)}/zip`,
  )
  await shots(page, 'export-success')
  const prefix = `brands/${String(carousel.brandId)}/boards/${boardId}/carousels/${carouselId}/exports/${String(row.id)}`
  expectEqual(
    'D1 holds one ready carousel_export of the saved revision, ',
    JSON.stringify(row),
    JSON.stringify({ id: row.id, revision: Number(carousel.revision), aspect: doc.aspect, status: 'ready' }),
  )
  const images = d1Rows(`select ordinal, r2_key as key, width, height from carousel_export_image where export_id = '${String(row.id)}' order by ordinal`)
  const names = doc.slides.map((_, i) => `${String(i + 1).padStart(2, '0')}.jpg`)
  expectEqual(
    'one carousel_export_image per slide, in order, each a JPEG in R2 at the export size',
    images.map((i) => `${i.ordinal} ${i.key} ${i.width}x${i.height} ${size(r2Object(String(i.key)))}`).join(' | '),
    names.map((n, i) => `${i} ${prefix}/${n} ${width}x${height} ${width}x${height}`).join(' | '),
  )
  expectEqual('the downloaded zip is the one in R2', Buffer.compare(first.bytes, r2Object(`${prefix}/carousel.zip`)), 0)
  const out = join(dir, 'first')
  execFileSync('unzip', ['-q', first.path, '-d', out])
  expectEqual(
    `the zip holds ${names[0]} to ${names.at(-1)}, each ${width} wide at the ${doc.aspect} shape and the same bytes as R2`,
    execFileSync('unzip', ['-Z1', first.path], { encoding: 'utf8' })
      .trim()
      .split('\n')
      .map((n, i) => `${n} ${size(readFileSync(join(out, n)))} ${Buffer.compare(readFileSync(join(out, n)), r2Object(String(images[i]?.key))) === 0}`)
      .join(' | '),
    names.map((n) => `${n} ${width}x${height} true`).join(' | '),
  )

  // The exported slide 1 against the editor's own drawing of it: both scaled to 54 px wide, the mean difference per
  // color channel inside the edge. Then the yellow text the editor journey placed, looked for where its layer sits in the JPEG.
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await page.mouse.move(1, 1)
  // The zoom control floats over the canvas; it is editor chrome, so it is hidden for the shot.
  const editorPng = await page.locator('[data-canvas]').screenshot({ style: '[aria-label="Zoom"] { visibility: hidden !important }' })
  if (process.env.VERIFY_SHOTS) writeFileSync(`${process.env.VERIFY_SHOTS}/export-compare-editor.png`, editorPng)
  const yellow = doc.slides[0].layers.find((l) => l.color === '#facc15')
  const compared = await page.evaluate(
    async ({ jpeg, png, box }) => {
      const load = async (src: string) => {
        const img = new Image()
        img.src = src
        await img.decode()
        return img
      }
      const pixels = (img: HTMLImageElement, w: number, h: number) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h })
        const context = canvas.getContext('2d')!
        // The default filter aliases a 20× shrink, so sharp white text on a dark slide would differ for the scaling alone.
        context.imageSmoothingQuality = 'high'
        context.drawImage(img, 0, 0, w, h)
        return context.getImageData(0, 0, w, h).data
      }
      const [exported, editor] = await Promise.all([load(`data:image/jpeg;base64,${jpeg}`), load(`data:image/png;base64,${png}`)])
      const w = 54
      const h = Math.round((w * exported.naturalHeight) / exported.naturalWidth)
      const a = pixels(exported, w, h)
      const b = pixels(editor, w, h)
      // The outer 2 px hold the canvas's selection ring and rounded corners, editor chrome the export never draws.
      let sum = 0
      let count = 0
      for (let y = 2; y < h - 2; y++) {
        for (let x = 2; x < w - 2; x++) {
          const i = (y * w + x) * 4
          sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
          count++
        }
      }
      const full = pixels(exported, exported.naturalWidth, exported.naturalHeight)
      let hits = 0
      if (box) {
        for (let y = Math.round(box.y); y < Math.min(exported.naturalHeight, box.y + box.h); y++) {
          for (let x = Math.round(box.x); x < Math.min(exported.naturalWidth, box.x + box.w); x++) {
            const i = (y * exported.naturalWidth + x) * 4
            if (Math.abs(full[i] - 250) + Math.abs(full[i + 1] - 204) + Math.abs(full[i + 2] - 21) < 90) hits++
          }
        }
      }
      return { diff: sum / (count * 3), hits }
    },
    {
      jpeg: readFileSync(join(out, names[0])).toString('base64'),
      png: editorPng.toString('base64'),
      box: yellow && { x: yellow.x * width, y: yellow.y * height, w: yellow.w * width, h: (yellow.size ?? 0.05) * width * 2.7 },
    },
  )
  expectEqual(`exported slide 1 matches the editor's slide 1 (mean difference ${compared.diff.toFixed(1)} of 255 at 54 px wide, under 12)`, compared.diff < 12, true)
  expectEqual(`the yellow text is drawn where its layer sits (${compared.hits} yellow pixels in its box)`, compared.hits > 200, true)

  await page.getByRole('button', { name: 'Export', exact: true }).click()
  const again = await exportAndDownload('again.zip')
  await sheet.getByRole('heading', { name: 'Your first carousel is ready' }).waitFor()
  expectEqual('a second Export with no edits returns the same export: one row, the same zip', `${exports().length} ${Buffer.compare(again.bytes, first.bytes)}`, '1 0')

  await page.getByRole('button', { name: 'Keep editing' }).click()
  const title = page.getByLabel('Carousel title')
  await title.fill(`${doc.title} v2`)
  await title.press('Enter')
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await exportAndDownload('edited.zip')
  await sheet.getByRole('heading', { name: 'Your carousel is ready' }).waitFor()
  const latest = Number(d1Rows(`select revision from carousel where id = '${carouselId}'`)[0].revision)
  expectEqual(
    'after an edit, Export flushes it first and renders the new revision, as a plain "Your carousel is ready"',
    JSON.stringify(exports().map((e) => [e.revision, e.status])),
    JSON.stringify([
      [Number(carousel.revision), 'ready'],
      [latest, 'ready'],
    ]),
  )
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await until('the sheet to close', async () => ((await sheet.count()) === 0 ? true : null))
  ok('Keep editing closes the sheet')
}

/** Save as style (docs/design/carousel-boards.md, "Save as style"): a new style from the carousel's slides, then a partial add to a style one image short of full. */
async function verifySaveAsStyle({ page, carouselId }: Ids) {
  const carousel = () => d1Rows(`select revision, ${CAROUSEL_DOC} as doc, brand_id as brandId from carousel where id = '${carouselId}'`)[0]
  const doc = JSON.parse(String(carousel().doc)) as Doc
  const brandId = String(carousel().brandId)
  const [width, height] = EXPORT_SIZE[doc.aspect]
  const slides = doc.slides.length
  const title = page.getByLabel('Carousel title')
  /** A rename, so the save renders a revision no export has drawn yet. */
  const rename = async (suffix: string) => {
    const before = Number(carousel().revision)
    await title.fill(`${doc.title} ${suffix}`)
    await title.press('Enter')
    await until('the rename to save', () => (Number(carousel().revision) > before ? Number(carousel().revision) : null), 15_000)
    return Number(carousel().revision)
  }
  const openSheet = async () => {
    await page.getByRole('button', { name: 'Carousel menu' }).click()
    await page.getByRole('menuitem', { name: 'Save as style…' }).click()
    return page.getByRole('dialog', { name: 'Save as style' })
  }
  const savedKeys = (styleId: string, revision: number, count: number) =>
    Array.from({ length: count }, (_, i) => `brands/${brandId}/styles/${styleId}/from-${carouselId}-r${revision}-${i}`)

  const revision = await rename('(style)')
  const name = `Saved from verify ${Date.now() % 100_000}`
  const sheet = await openSheet()
  await sheet.getByLabel('Style name').fill(name)
  await shots(page, 'save-as-style')
  await sheet.getByRole('button', { name: 'Save as style' }).click()
  await sheet.getByRole('heading', { name: `Saved to “${name}”` }).waitFor({ timeout: 120_000 })
  const [style] = d1Rows(`select id from carousel_style where brand_id = '${brandId}' and title = '${name}'`)
  const styleId = String(style?.id)
  expectEqual(
    'Save as style → New style reaches done with a link to the new style and how many slides it holds',
    `${await sheet.getByRole('status').first().textContent()} | ${await sheet.getByRole('link', { name: 'Open the style' }).getAttribute('href')}`,
    `Added ${slides} slide${slides === 1 ? '' : 's'}. | /styles/${styleId}`,
  )
  await shots(page, 'save-as-style-done')
  const keys = savedKeys(styleId, revision, slides)
  expectEqual(
    'D1 has the new style with one image per slide, in order, at the export size, from this carousel',
    JSON.stringify(d1Rows(`select ordinal, r2_key as key, source_carousel_id as source, width, height from carousel_style_image where style_id = '${styleId}' order by ordinal`)),
    JSON.stringify(keys.map((key, ordinal) => ({ ordinal, key, source: carouselId, width, height }))),
  )
  expectEqual(
    "the export of that revision records the style and how many slides it holds",
    JSON.stringify(d1Rows(`select status, style_id as styleId, style_added as added from carousel_export where carousel_id = '${carouselId}' and revision = ${revision}`)),
    JSON.stringify([{ status: 'ready', styleId, added: slides }]),
  )
  expectEqual(
    'R2 has each slide under the deterministic key, a JPEG at the export size',
    r2Keys(`brands/${brandId}/styles/${styleId}/`).sort().map((key) => `${key} ${size(r2Object(key))}`).join(' | '),
    [...keys].sort().map((key) => `${key} ${width}x${height}`).join(' | '),
  )
  await sheet.getByRole('link', { name: 'Open the style' }).click()
  await page.waitForURL(`**/styles/${styleId}`)
  const shown = page.locator(`li[data-tile] img[src^="/api/styles/${styleId}/images/"]`)
  await until('the style page to show the saved slides', async () => ((await shown.count()) >= slides ? true : null))
  expectEqual('the style page shows the saved slides', await shown.count(), slides)
  await shots(page, 'save-as-style-style-page')
  await page.goBack()
  await page.locator('[data-canvas]').waitFor()

  // One place left: the first slide goes in, the rest don't, and the sheet says so.
  const seeded = 19 - slides
  if (seeded < 0) throw new Error(`the partial add needs a carousel of 2 to 19 slides, not ${slides}`)
  d1Rows(
    `insert into carousel_style_image (id, style_id, ordinal, r2_key, file_name, content_type, size_bytes, width, height) values ${Array.from(
      { length: seeded },
      (_, i) => `('verify-seed-${styleId}-${i}', '${styleId}', ${slides + i}, 'brands/${brandId}/styles/${styleId}/verify-seed-${i}', 'seed.jpg', 'image/jpeg', 1, ${width}, ${height})`,
    ).join(', ')}`,
  )
  const next = await rename('(style 2)')
  const again = await openSheet()
  await again.getByLabel('Add to an existing style').check()
  await again.getByRole('combobox', { name: /^Style/ }).click()
  await page.getByRole('listbox', { name: 'Style' }).getByRole('option', { name: new RegExp(`^${name}.*19 of 20 images`) }).click()
  await again.getByRole('button', { name: 'Save as style' }).click()
  await again.getByRole('heading', { name: `Saved to “${name}”` }).waitFor({ timeout: 120_000 })
  expectEqual(
    'adding to a style one short of full adds the first slide and says the style is full',
    await again.getByRole('status').first().textContent(),
    `Added 1 of ${slides} slides; the style is full.`,
  )
  await shots(page, 'save-as-style-partial')
  expectEqual(
    'D1: the style holds 20 images, the last the first slide of the new revision',
    JSON.stringify(d1Rows(`select count(*) as n, max(ordinal) as last, (select r2_key from carousel_style_image where style_id = '${styleId}' order by ordinal desc limit 1) as key from carousel_style_image where style_id = '${styleId}'`)),
    JSON.stringify([{ n: 20, last: 19, key: savedKeys(styleId, next, 1)[0] }]),
  )
  await again.getByRole('button', { name: 'Keep editing' }).click()
}

async function verifyCaptions({ page, carouselId }: Ids) {
  const row = () => d1Rows(`select revision, ${CAROUSEL_DOC} as doc from carousel where id = '${carouselId}'`)[0]
  const doc = () => JSON.parse(String(row().doc)) as Doc
  const newestEdit = (slideId: string) =>
    d1Rows(`select id, status, error_code as error, applied, source_photo_id as source, result_photo_id as result from photo_edit where carousel_id = '${carouselId}' and slide_id = '${slideId}' order by rowid desc limit 1`)[0]
  const editCount = () => Number(d1Rows(`select count(*) as n from photo_edit where carousel_id = '${carouselId}'`)[0].n)
  const canvasPhoto = () => page.locator('[data-canvas] img').first().evaluate((i: HTMLImageElement) => new URL(i.src).pathname.split('/').at(-1))
  const showing = (photoId: string) => until(`the slide to show ${photoId}`, async () => ((await canvasPhoto()) === photoId ? true : null), 15_000)
  const landed = async (revision: number) => {
    await until(`revision ${revision}`, () => (Number(row().revision) >= revision ? true : null), 15_000)
    expectEqual(`one pick, one revision (${revision})`, Number(row().revision), revision)
    return JSON.parse(String(d1Rows(`select ops from carousel_revision where carousel_id = '${carouselId}' and revision = ${revision}`)[0].ops)) as { op: string; patch?: { photoId?: string } }[]
  }
  const inspector = page.getByRole('region', { name: 'Inspector' })
  const panel = inspector.getByRole('region', { name: 'Remove captions' })
  // The slide's photo is an image layer: picking it in the layer list opens its panel with the photo tools.
  const openPhoto = () => inspector.getByRole('button', { name: 'Photo', exact: true }).click()
  const photoOf = (index: number) => slidePhoto(doc().slides[index])!.photoId
  const momentOf = (photoId: string) => Number(d1Rows(`select time_ms as t from photo where id = '${photoId}'`)[0].t)
  /** The slide panel at 1280 and, through the phone's Photo tool, at 390. */
  const photoShots = async (name: string) => {
    const dir = process.env.VERIFY_SHOTS
    if (!dir) return
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
    const size = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name: 'Photo' }).click()
    await page.getByRole('region', { name: 'Edit' }).getByRole('region', { name: 'Remove captions' }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${dir}/${name}-390.png` })
    if (size) await page.setViewportSize(size)
  }

  await fakeAi('/__fake/reset')
  const slide = doc().slides[0]
  const original = photoOf(0)
  let revision = Number(row().revision)
  await openPhoto()
  await panel.getByRole('heading', { name: 'Captions in the photo?' }).waitFor()
  expectEqual(
    'the slide panel shows the photo\'s moment and the Captions in the photo? card with Remove captions',
    `${await inspector.getByText('From your video at').textContent()} ${await panel.getByRole('button', { name: 'Remove captions' }).count()}`,
    `From your video at ${clock(momentOf(original))} 1`,
  )
  await photoShots('photo-idle')

  await fakeAi('/__fake/fail-next-edit')
  await panel.getByRole('button', { name: 'Remove captions' }).click()
  await panel.getByRole('alert').waitFor({ timeout: 60_000 })
  const failed = newestEdit(slide.id)
  expectEqual(
    'a model failure shows the clear copy and Try again; D1 has the edit failed with edit_failed and the photo unchanged',
    `${await panel.getByRole('alert').textContent()} ${await panel.getByRole('button', { name: 'Try again' }).count()} ${failed.status} ${failed.error} ${failed.applied} ${photoOf(0) === original} ${Number(row().revision) === revision} ${await canvasPhoto()}`,
    `Couldn't remove the captions. The image model didn't finish. Your original photo is unchanged. 1 failed edit_failed 0 true true ${original}`,
  )
  await photoShots('photo-failed')

  // Slow enough to see the working state, reload in the middle of it, and still find it working.
  await fakeAi('/__fake/edit-delay?ms=20000')
  await panel.getByRole('button', { name: 'Try again' }).click()
  await panel.getByText('Removing captions…').waitFor()
  expectEqual(
    'while it works the slide shimmers with "Removing captions…" and the panel says About 20 seconds with Cancel',
    `${await page.locator('[data-workspace]').getByText('Removing captions…').isVisible()} ${(await panel.textContent())?.includes('About 20 seconds')} ${await panel.getByRole('button', { name: 'Cancel' }).count()}`,
    'true true 1',
  )
  await photoShots('photo-working')
  await page.reload()
  await page.locator('[data-canvas]').waitFor()
  await openPhoto()
  await panel.getByText('Removing captions…').waitFor()
  ok('after a reload the slide panel picks the working edit back up from getPhotoVersions')
  const toast = page.getByRole('status').filter({ hasText: 'Captions removed from slide 1' })
  await toast.waitFor({ timeout: 60_000 })
  const done = newestEdit(slide.id)
  const shownNow = await canvasPhoto()
  await toast.getByRole('button', { name: 'Undo' }).click()
  const [photo] = d1Rows(`select origin, from_photo_id as fromId, edit, r2_key as key from photo where id = '${String(done.result)}'`)
  const applied = d1Rows(`select revision, ops from carousel_revision where carousel_id = '${carouselId}' and batch_id = 'edit-${String(done.id)}'`)[0]
  expectEqual(
    'when it finishes the slide shows the No captions photo without a reload: the edit is ready and applied as one layer.update of the photo layer, its photo an edit of the frame in R2 from the fake model',
    `${shownNow} ${done.status} ${done.applied} ${done.source} ${photo?.origin} ${photo?.fromId} ${photo?.edit} ${r2Object(String(photo?.key)).includes('fake-ai: captions removed')} ${applied?.revision} ${String(applied?.ops).includes('"layer.update"')}`,
    `${String(done.result)} ready 1 ${original} edit ${original} remove_captions true ${revision + 1} true`,
  )
  revision++
  let ops = await landed(++revision)
  await showing(original)
  expectEqual('Undo on the toast puts the original back as one layer.update', `${ops.map((o) => o.op)} ${ops[0]?.patch?.photoId}`, `layer.update ${original}`)

  const show = panel.getByRole('radiogroup', { name: 'Versions' })
  await show.waitFor()
  expectEqual(
    'the panel lists the Original and No captions versions, Original on the slide, and a quiet Remove captions from the other slides that has not run',
    `${await show.getByRole('radio', { checked: true }).textContent()} ${await show.getByRole('radio').count()} ${await panel.getByRole('button', { name: /^Remove captions from the other \d+ slides?$/ }).count()} ${editCount()}`,
    'OriginalOn the slide 2 1 2',
  )
  await show.getByRole('radio', { name: 'No captions' }).click()
  await showing(String(done.result))
  await panel.getByRole('button', { name: 'Use this version' }).waitFor()
  expectEqual('picking a version only compares it on the slide and saves nothing', Number(row().revision), revision)
  await panel.getByRole('button', { name: 'Back to current' }).click()
  await showing(original)
  expectEqual('Back to current shows the slide photo again and saves nothing', Number(row().revision), revision)

  await show.getByRole('radio', { name: 'No captions' }).click()
  await panel.getByRole('button', { name: 'Use this version' }).click()
  ops = await landed(++revision)
  await showing(String(done.result))
  expectEqual('Use this version puts No captions on the slide as one layer.update', `${ops.map((o) => o.op)} ${ops[0]?.patch?.photoId}`, `layer.update ${String(done.result)}`)
  await photoShots('photo-done')

  await show.getByRole('radio', { name: 'Original' }).click()
  await showing(original)
  await panel.getByRole('button', { name: 'Use this version' }).click()
  ops = await landed(++revision)
  await showing(original)
  expectEqual('comparing Original and using it switches back as one layer.update', `${ops.map((o) => o.op)} ${ops[0]?.patch?.photoId}`, `layer.update ${original}`)

  // Page Down makes slide 2 current wherever the canvas is panned; a click on it can land on the inspector.
  await page.keyboard.press('PageDown')
  await page.getByRole('region', { name: 'Inspector' }).getByRole('heading', { name: 'Slide 2', exact: true }).waitFor()
  // Slide 2 was added on slide 1's photo, which already has a No captions version; another moment gives it a fresh frame.
  await page.getByRole('slider', { name: 'Frame for slide 2' }).focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
  await page.getByRole('button', { name: 'Use this moment' }).click()
  await landed(++revision)
  const second = doc().slides[1]
  const secondPhoto = photoOf(1)
  await openPhoto()
  await fakeAi('/__fake/edit-delay?ms=6000')
  await panel.getByRole('button', { name: 'Remove captions', exact: true }).click()
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await panel.getByRole('heading', { name: 'Captions in the photo?' }).waitFor()
  const cancelled = newestEdit(second.id)
  // The fake still answers after 6 s; the Workflow, if it outlived terminate(), must throw the result away.
  await page.waitForTimeout(8000)
  expectEqual(
    'Cancel stops it: the edit is cancelled, nothing is applied, and no photo is kept',
    `${cancelled.status} ${newestEdit(second.id).applied} ${d1Rows(`select count(*) as n from photo where id = 'ph_${String(cancelled.id).replaceAll('-', '')}'`)[0].n} ${photoOf(1) === secondPhoto} ${Number(row().revision) === revision}`,
    'cancelled 0 0 true true',
  )

  await fakeAi('/__fake/reset')
  // Slide 1 may sit off screen behind the app bar by now; Page Up makes it current and pans it into view.
  await page.keyboard.press('PageUp')
  await page.getByRole('region', { name: 'Inspector' }).getByRole('heading', { name: 'Slide 1', exact: true }).waitFor()
  const handle = page.getByRole('slider', { name: 'Frame for slide 1' })
  await handle.focus()
  await page.keyboard.press('ArrowRight')
  await page.getByRole('button', { name: 'Use this moment' }).click()
  await landed(revision + 1)
  await openPhoto()
  await panel.getByRole('heading', { name: 'Captions in the photo?' }).waitFor()
  expectEqual(
    'after Use this moment the slide shows the new frame and the panel offers Remove captions again, with nothing run',
    `${photoOf(0) !== original} ${await panel.getByRole('button', { name: 'Remove captions' }).count()} ${editCount()}`,
    'true 1 3',
  )
}
