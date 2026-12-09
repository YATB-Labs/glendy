// Export and Remove captions for verify:flow (docs/design/carousel-editor.md, "Export and download" and "The Photo
// panel: Remove captions"), on the carousel the editor journey edited. Export renders in a local Chrome that stands in
// for Browser Run; Remove captions calls the fake AI server, which verify steers to be slow or to fail.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { EXPORT_SIZE } from '../src/lib/carousel-doc.ts'
import { jpegSize } from '../src/lib/jpeg.ts'
import { FAKE_AI_PORT } from './fake-ai.ts'
import { type Doc, clock, d1Rows, expectEqual, ok, r2Object, shots, sleep, until } from './verify-harness.ts'
import { verifyExportedPhotos } from './verify-photo-layers.ts'
import type { CarouselDoc } from '../src/lib/carousel-doc.ts'

type Ids = { page: Page; base: string; conversionId: string; carouselId: string }

const BEST_FOR = { '4:5': 'best for Instagram and Facebook', '1:1': 'best for square grids and Facebook', '9:16': 'best for TikTok photo posts and Stories' } as const
const fakeAi = (path: string) => fetch(`http://localhost:${FAKE_AI_PORT}${path}`, { method: 'POST' })

const size = (jpeg: Uint8Array) => {
  const found = jpegSize(jpeg)
  return found ? `${found.width}x${found.height}` : 'not a jpeg'
}

export async function verifyExportAndCaptions(check: Ids) {
  await check.page.goto(`${check.base}/carousels/${check.conversionId}/${check.carouselId}`)
  await check.page.locator('[data-canvas]').waitFor()
  await verifyExport(check)
  await verifyCaptions(check)
}

async function verifyExport({ page, conversionId, carouselId }: Ids) {
  const carousel = d1Rows(`select revision, doc, brand_id as brandId from carousel where id = '${carouselId}'`)[0]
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
  const prefix = `brands/${String(carousel.brandId)}/carousels/${carouselId}/exports/${String(row.id)}`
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

  await verifyExportedPhotos(page, conversionId, JSON.parse(String(carousel.doc)) as CarouselDoc, (i) => readFileSync(join(out, names[i])))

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

async function verifyCaptions({ page, carouselId }: Ids) {
  const row = () => d1Rows(`select revision, doc from carousel where id = '${carouselId}'`)[0]
  const doc = () => JSON.parse(String(row().doc)) as Doc
  const newestEdit = (slideId: string) =>
    d1Rows(`select id, status, error_code as error, applied, source_photo_id as source, result_photo_id as result from photo_edit where carousel_id = '${carouselId}' and slide_id = '${slideId}' order by rowid desc limit 1`)[0]
  const editCount = () => Number(d1Rows(`select count(*) as n from photo_edit where carousel_id = '${carouselId}'`)[0].n)
  const canvasPhoto = () => page.locator('[data-canvas] img').first().evaluate((i: HTMLImageElement) => new URL(i.src).pathname.split('/').at(-1))
  const showing = (photoId: string) => until(`the slide to show ${photoId}`, async () => ((await canvasPhoto()) === photoId ? true : null), 15_000)
  const landed = async (revision: number) => {
    await until(`revision ${revision}`, () => (Number(row().revision) >= revision ? true : null), 15_000)
    expectEqual(`one pick, one revision (${revision})`, Number(row().revision), revision)
    return JSON.parse(String(d1Rows(`select ops from carousel_revision where carousel_id = '${carouselId}' and revision = ${revision}`)[0].ops)) as { op: string; photoId?: string }[]
  }
  const inspector = page.getByRole('region', { name: 'Inspector' })
  const panel = inspector.getByRole('region', { name: 'Remove captions' })
  const openPhoto = () => inspector.getByRole('button', { name: /^Slide \d+$/ }).click()
  /** The slide panel at 1280 and, through the phone's Layers tool and the Slide row, at 390. */
  const photoShots = async (name: string) => {
    const dir = process.env.VERIFY_SHOTS
    if (!dir) return
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
    const size = page.viewportSize()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name: 'Layers' }).click()
    await page.getByRole('region', { name: 'Layers' }).getByRole('button', { name: /^Slide \d+$/ }).click()
    await page.getByRole('region', { name: 'Edit' }).getByRole('region', { name: 'Remove captions' }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(300)
    await page.screenshot({ path: `${dir}/${name}-390.png` })
    if (size) await page.setViewportSize(size)
  }

  await fakeAi('/__fake/reset')
  const slide = doc().slides[0]
  const original = slide.photo!.photoId
  let revision = Number(row().revision)
  await openPhoto()
  await panel.getByRole('heading', { name: 'Captions in the photo?' }).waitFor()
  expectEqual(
    'the slide panel shows the photo\'s moment and the Captions in the photo? card with Remove captions',
    `${await inspector.getByText('From your video at').textContent()} ${await panel.getByRole('button', { name: 'Remove captions' }).count()}`,
    `From your video at ${clock(slide.photo!.timeMs ?? 0)} 1`,
  )
  await photoShots('photo-idle')

  await fakeAi('/__fake/fail-next-edit')
  await panel.getByRole('button', { name: 'Remove captions' }).click()
  await panel.getByRole('alert').waitFor({ timeout: 60_000 })
  const failed = newestEdit(slide.id)
  expectEqual(
    'a model failure shows the clear copy and Try again; D1 has the edit failed with edit_failed and the photo unchanged',
    `${await panel.getByRole('alert').textContent()} ${await panel.getByRole('button', { name: 'Try again' }).count()} ${failed.status} ${failed.error} ${failed.applied} ${doc().slides[0].photo!.photoId === original} ${Number(row().revision) === revision} ${await canvasPhoto()}`,
    `Couldn't remove the captions. The image model didn't finish. Your original photo is unchanged. 1 failed edit_failed 0 true true ${original}`,
  )
  await photoShots('photo-failed')

  // The fake holds the edit, so the working state stays up through a reload until the journey releases it.
  await fakeAi('/__fake/hold-edits')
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
  await fakeAi('/__fake/release-edits')
  const toast = page.getByRole('status').filter({ hasText: 'Captions removed from slide 1' })
  await toast.waitFor({ timeout: 60_000 })
  const done = newestEdit(slide.id)
  const shownNow = await canvasPhoto()
  await toast.getByRole('button', { name: 'Undo' }).click()
  const [photo] = d1Rows(`select origin, from_photo_id as fromId, edit, r2_key as key from carousel_photo where id = '${String(done.result)}'`)
  const applied = d1Rows(`select revision, ops from carousel_revision where carousel_id = '${carouselId}' and batch_id = 'edit-${String(done.id)}'`)[0]
  expectEqual(
    'when it finishes the slide shows the No captions photo without a reload: the edit is ready and applied as one slide.setPhoto, its photo an edit of the frame in R2 from the fake model',
    `${shownNow} ${done.status} ${done.applied} ${done.source} ${photo?.origin} ${photo?.fromId} ${photo?.edit} ${r2Object(String(photo?.key)).includes('fake-ai: captions removed')} ${applied?.revision} ${String(applied?.ops).includes('slide.setPhoto')}`,
    `${String(done.result)} ready 1 ${original} edit ${original} remove_captions true ${revision + 1} true`,
  )
  revision++
  let ops = await landed(++revision)
  await showing(original)
  expectEqual('Undo on the toast puts the original back as one slide.setPhoto', `${ops.map((o) => o.op)} ${ops[0]?.photoId}`, `slide.setPhoto ${original}`)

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
  expectEqual('Use this version puts No captions on the slide as one slide.setPhoto', `${ops.map((o) => o.op)} ${ops[0]?.photoId}`, `slide.setPhoto ${String(done.result)}`)
  await photoShots('photo-done')

  await show.getByRole('radio', { name: 'Original' }).click()
  await showing(original)
  await panel.getByRole('button', { name: 'Use this version' }).click()
  ops = await landed(++revision)
  await showing(original)
  expectEqual('comparing Original and using it switches back as one slide.setPhoto', `${ops.map((o) => o.op)} ${ops[0]?.photoId}`, `slide.setPhoto ${original}`)

  // Page Down makes slide 2 current wherever the canvas is panned; a click on it can land on the inspector.
  await page.keyboard.press('PageDown')
  await page.getByRole('region', { name: 'Inspector' }).getByRole('heading', { name: 'Slide 2', exact: true }).waitFor()
  // Slide 2 was added on slide 1's photo, which already has a No captions version; another moment gives it a fresh frame.
  await page.getByRole('slider', { name: 'Frame for slide 2' }).focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
  await page.getByRole('button', { name: 'Use this moment' }).click()
  await landed(++revision)
  const second = doc().slides[1]
  await openPhoto()
  await fakeAi('/__fake/hold-edits')
  const editCalls = async () => ((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as { provider: string }[]).filter((r) => r.provider === 'openai').length
  const before = await editCalls()
  await panel.getByRole('button', { name: 'Remove captions', exact: true }).click()
  // Cancel while the model call is in flight, held by the fake.
  await until('the edit to reach the fake model', async () => ((await editCalls()) > before ? true : null))
  await panel.getByRole('button', { name: 'Cancel' }).click()
  await panel.getByRole('heading', { name: 'Captions in the photo?' }).waitFor()
  const cancelled = newestEdit(second.id)
  // The fake answers now; a Workflow that outlived terminate() would apply it within moments, so give it one.
  await fakeAi('/__fake/release-edits')
  await sleep(1500)
  expectEqual(
    'Cancel stops it: the edit is cancelled, nothing is applied, and no photo is kept',
    `${cancelled.status} ${newestEdit(second.id).applied} ${d1Rows(`select count(*) as n from carousel_photo where id = 'ph_${String(cancelled.id).replaceAll('-', '')}'`)[0].n} ${doc().slides[1].photo!.photoId === second.photo!.photoId} ${Number(row().revision) === revision}`,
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
    `${doc().slides[0].photo!.photoId !== original} ${await panel.getByRole('button', { name: 'Remove captions' }).count()} ${editCount()}`,
    'true 1 3',
  )
}
