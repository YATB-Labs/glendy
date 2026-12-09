// Photo layers for verify:flow (docs/design/carousel-editor.md, "Photo layers"), on slide 3 of the carousel the editor
// journey edited: an upload clicked onto the selected slide, the which-slide question with no slide selected, Pick a
// moment with the frame timeline aimed at the layer, Replace from Uploads and from the video, and a tile dropped onto
// the slide and onto a photo. The uploads are seeded in D1 and local R2, so Glendy's analysis (and the fake AI) stays
// out of it. Slide 3 is left with the magenta upload on top, which verify-export looks for in the exported JPEG.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import type { CarouselDoc, PhotoLayer } from '../src/lib/carousel-doc.ts'
import { clock, state, d1Rows, expectEqual, ok, r2Object, shot, until } from './verify-harness.ts'

type Ids = { page: Page; base: string; conversionId: string; carouselId: string }

/** The solid-color uploads, by file name: magenta landscape, cyan portrait. */
export const UPLOADS = { magenta: { rgb: [255, 0, 255], width: 800, height: 600 }, cyan: { rgb: [0, 255, 255], width: 600, height: 800 } } as const

/** Saves a solid PNG as a ready upload of the carousel's brand, as the Uploads route would, and returns its asset id. */
async function seedUpload(page: Page, brandId: string, userId: string, name: keyof typeof UPLOADS) {
  const { rgb, width, height } = UPLOADS[name]
  const png = await page.evaluate(
    async ({ rgb, width, height }) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height })
      const context = canvas.getContext('2d')!
      context.fillStyle = `rgb(${rgb.join(',')})`
      context.fillRect(0, 0, width, height)
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))
      return btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())))
    },
    { rgb: [...rgb], width, height },
  )
  const bytes = Buffer.from(png, 'base64')
  const id = `as_verify${name}`
  const key = `brands/${brandId}/library/${id}`
  const file = join(mkdtempSync(join(tmpdir(), 'glendy-upload-')), `verify-${name}.png`)
  writeFileSync(file, bytes)
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `glendy-media/${key}`, '--local', '--persist-to', state(), '--file', file, '--content-type', 'image/png'], { stdio: 'ignore' })
  d1Rows(
    `insert into brand_asset (id, brand_id, uploaded_by_user_id, kind, origin, status, file_name, content_type, size_bytes, r2_key, width, height)
     values ('${id}', '${brandId}', '${userId}', 'photo', 'upload', 'ready', 'verify-${name}.png', 'image/png', ${bytes.length}, '${key}', ${width}, ${height})`,
  )
  return id
}

export async function verifyPhotoLayers({ page, base, conversionId, carouselId }: Ids) {
  const row = () => d1Rows(`select revision, doc from carousel where id = '${carouselId}'`)[0]
  const doc = () => JSON.parse(String(row().doc)) as CarouselDoc
  const slide3 = () => doc().slides[2]
  const photos = () => slide3().layers.filter((l): l is PhotoLayer => l.type === 'photo')
  const lastOps = () => JSON.parse(String(d1Rows(`select ops from carousel_revision where carousel_id = '${carouselId}' order by revision desc limit 1`)[0].ops)) as { op: string; patch?: object }[]
  const landed = async (revision: number) => {
    await until(`revision ${revision}`, () => (Number(row().revision) >= revision ? true : null), 20_000)
    expectEqual(`one gesture, one revision (${revision})`, Number(row().revision), revision)
    return lastOps()
  }
  const momentOf = (photoId: string) => d1Rows(`select time_ms as timeMs from carousel_photo where id = '${photoId}'`)[0]?.timeMs ?? null
  const copyOf = (assetId: string) => d1Rows(`select id from carousel_photo where conversion_id = '${conversionId}' and origin = 'library' and asset_id = '${assetId}'`).map((r) => String(r.id))
  const { brandId, userId } = d1Rows(`select c.brand_id as brandId, b.owner_user_id as userId from carousel c join brand b on b.id = c.brand_id where c.id = '${carouselId}'`)[0] as {
    brandId: string
    userId: string
  }
  const magenta = await seedUpload(page, brandId, userId, 'magenta')
  const cyan = await seedUpload(page, brandId, userId, 'cyan')

  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()
  await page.keyboard.press('PageDown')
  await page.keyboard.press('PageDown')
  const inspector = page.getByRole('region', { name: 'Inspector' })
  await inspector.getByRole('heading', { name: 'Slide 3', exact: true }).waitFor()
  const rail = page.getByRole('navigation', { name: 'Editor tools' })
  await rail.getByRole('button', { name: 'Uploads' }).click()
  const uploads = page.getByRole('complementary', { name: 'Uploads' })
  const tile = (verb: 'Add' | 'Use', name: keyof typeof UPLOADS) => uploads.getByRole('button', { name: `${verb} verify-${name}`, exact: true })
  await tile('Add', 'magenta').waitFor()
  expectEqual(
    'the Uploads tab offers Pick a moment from the video above the brand’s photos, and the Elements tab has no photo',
    `${await uploads.getByRole('heading', { name: 'From your video' }).count()} ${await uploads.getByRole('button', { name: /^Pick a moment/ }).count()} ${await uploads.getByRole('heading', { name: 'Your photos' }).count()}`,
    '1 1 1',
  )
  let revision = Number(row().revision)

  await tile('Add', 'magenta').click()
  let ops = await landed(++revision)
  const [magentaCopy] = copyOf(magenta)
  const [added] = photos()
  expectEqual(
    'a click on an upload copies it into the carousel’s photos and adds it to the selected slide as one layer.add of a photo layer from Uploads, centered, at the photo’s shape',
    `${ops.map((o) => o.op).join(',')} ${added?.photoId === magentaCopy} ${momentOf(added.photoId)} ${added?.x} ${Math.abs((added?.w ?? 0) / (added?.h ?? 1) - 4 / 3) < 0.01}`,
    `layer.add true null 0.2 true`,
  )
  await page.getByRole('status').filter({ hasText: 'Added to Slide 3' }).waitFor()
  expectEqual(
    'it lands selected, with "Added to Slide 3 · Undo", a "Photo · verify-magenta" row, its source and Replace in the inspector, and no frame timeline',
    [
      await inspector.getByRole('button', { name: 'Photo · verify-magenta', exact: true }).getAttribute('aria-current'),
      await inspector.getByText('From your uploads').count(),
      await inspector.getByRole('button', { name: 'Replace' }).count(),
      await page.getByRole('slider', { name: /^Frame for/ }).count(),
      await page.locator('[data-canvas] [data-layer] img[data-slide-photo]').count(),
    ].join(' '),
    'true 1 1 0 1',
  )
  await shot(page, 'photo-layer-added')

  await tile('Add', 'magenta').click()
  await landed(++revision)
  expectEqual('picking the same upload again reuses its one copy', `${copyOf(magenta).length} ${photos().map((p) => p.photoId === magentaCopy).join(',')}`, '1 true,true')
  await page.getByRole('status').filter({ hasText: 'Added to Slide 3' }).getByRole('button', { name: 'Undo' }).click()
  await landed(++revision)
  expectEqual('Undo on the toast takes the second one off', photos().length, 1)

  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.getByRole('region', { name: 'Inspector' }).waitFor({ state: 'detached' })
  await tile('Add', 'cyan').click()
  const ask = page.getByRole('dialog', { name: 'Add this photo to which slide?' })
  await ask.waitFor()
  await ask.getByRole('button', { name: 'Slide 2', exact: true }).hover()
  expectEqual(
    'with no slide selected a click asks which slide, one number per slide, and hovering a number outlines that slide',
    `${await ask.getByRole('button', { name: /^Slide \d+$/ }).count()} ${await page.locator('[data-slide="2"] .outline-brand-500').count()}`,
    `${doc().slides.length} 1`,
  )
  await shot(page, 'photo-layer-which-slide')
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await ask.waitFor({ state: 'detached' })
  expectEqual('Cancel closes it and changes nothing', Number(row().revision), revision)
  await tile('Add', 'cyan').click()
  await ask.getByRole('button', { name: 'Slide 3', exact: true }).click()
  ops = await landed(++revision)
  const [cyanCopy] = copyOf(cyan)
  expectEqual(
    'picking a number adds the photo to that slide, and selects the slide and the new layer',
    `${ops[0].op} ${photos().at(-1)?.photoId === cyanCopy} ${await inspector.getByRole('button', { name: 'Photo · verify-cyan', exact: true }).getAttribute('aria-current')}`,
    'layer.add true true',
  )
  await page.keyboard.press('Delete')
  await landed(++revision)

  await uploads.getByRole('button', { name: /^Pick a moment/ }).click()
  ops = await landed(++revision)
  const frameLayer = photos().at(-1)!
  const [cut] = d1Rows(`select time_ms as timeMs, r2_key as key from carousel_photo where id = '${frameLayer.photoId}' and origin = 'frame'`)
  const cutAt = Number(cut?.timeMs)
  const timeline = page.getByRole('slider', { name: 'Frame for the photo on slide 3' })
  await timeline.waitFor()
  expectEqual(
    'Pick a moment cuts a frame at the slide’s place in the video, its moment on the photo’s row, and adds it as a photo layer, selected, with the frame timeline docked for it and no toast over it',
    `${ops[0].op} ${Number.isFinite(cutAt)} ${await inspector.getByRole('button', { name: `Photo · ${clock(cutAt)}`, exact: true }).getAttribute('aria-current')} ${await inspector.getByText('From the video').count()} ${await page.getByRole('status').filter({ hasText: 'Added to' }).count()}`,
    'layer.add true true 1 0',
  )
  await timeline.focus()
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowLeft')
  const target = cutAt - 2000
  await page.getByText(`Previewing ${clock(target)}`).waitFor()
  expectEqual(
    'dragging the handle previews the moment inside the photo layer, not under the slide, says it is not saved yet, and saves nothing',
    `${await page.locator('[data-canvas] [data-layer] video[data-preview]').count()} ${await page.locator('[data-canvas] > div > video[data-preview]').count()} ${await inspector.getByText(`moved to ${clock(target)}, not saved yet`).count()} ${Number(row().revision)}`,
    `1 0 1 ${revision}`,
  )
  await shot(page, 'photo-layer-moment')
  await page.getByRole('button', { name: 'Use this moment' }).click()
  ops = await landed(++revision)
  const moved = photos().find((p) => p.id === frameLayer.id)!
  const [frame] = d1Rows(`select id, time_ms as timeMs from carousel_photo where id = '${moved.photoId}'`)
  expectEqual(
    'Use this moment cuts that frame, with its moment on its row, and puts it in the layer as one layer.update of the photo',
    `${ops.map((o) => `${o.op}:${Object.keys(o.patch ?? {}).sort().join('+')}`).join(',')} ${Math.abs(target - Number(frame?.timeMs)) < 200}`,
    'layer.update:crop+photoId true',
  )
  expectEqual(
    'the frame is a JPEG in the local R2 bucket under the conversion',
    `${String(cut?.key).includes(`/conversions/${conversionId}/photos/`)} ${r2Object(String(cut?.key)).subarray(0, 2).toString('hex')}`,
    'true ffd8',
  )
  const photoPath = `/api/conversions/${conversionId}/photos/${String(frame?.id)}`
  const served = await page.request.get(base + photoPath)
  expectEqual('the photo route serves the JPEG with a long private cache', `${served.status()} ${served.headers()['cache-control']}`, '200 private, max-age=31536000, immutable')
  expectEqual('a request without a session gets 404 for a photo', (await fetch(base + photoPath)).status, 404)
  await page.keyboard.press('Delete')
  await landed(++revision)

  await inspector.getByRole('button', { name: 'Photo · verify-magenta', exact: true }).click()
  const before = photos()[0]
  const beforeAt = slide3().layers.findIndex((l) => l.id === before.id)
  await inspector.getByRole('button', { name: 'Replace' }).click()
  await shot(page, 'photo-layer-replace')
  await page.getByRole('menuitem', { name: /^From your uploads/ }).click()
  await tile('Use', 'cyan').click()
  ops = await landed(++revision)
  const swapped = photos()[0]
  expectEqual(
    'Replace → From your uploads turns a click into a swap: one layer.update of the photo, same box and place in the stack',
    `${ops[0].op} ${swapped.id === before.id} ${swapped.photoId === cyanCopy} ${[swapped.x, swapped.y, swapped.w, swapped.h].join(',') === [before.x, before.y, before.w, before.h].join(',')} ${slide3().layers.findIndex((l) => l.id === swapped.id)}`,
    `layer.update true true true ${beforeAt}`,
  )
  expectEqual('after the swap a click adds again', await tile('Add', 'magenta').count(), 1)
  await inspector.getByRole('button', { name: 'Replace' }).click()
  await page.getByRole('menuitem', { name: /^From your uploads/ }).click()
  await tile('Use', 'magenta').click()
  await landed(++revision)
  expectEqual('swapping back reuses the first copy', photos()[0].photoId, magentaCopy)

  const slideBox = (await page.locator('[data-slide="3"] [data-canvas]').boundingBox())!
  await tile('Add', 'cyan').dragTo(page.locator('[data-slide="3"] [data-canvas]'), { targetPosition: { x: slideBox.width * 0.05, y: slideBox.height * 0.05 } })
  ops = await landed(++revision)
  const dropped = photos().at(-1)!
  expectEqual('a tile dropped on a slide adds it where it lands', `${ops[0].op} ${dropped.photoId === cyanCopy} ${dropped.x} ${dropped.y}`, 'layer.add true 0 0')
  await tile('Add', 'magenta').dragTo(page.locator('[data-slide="3"] [data-canvas]'), { targetPosition: { x: slideBox.width * 0.05, y: slideBox.height * 0.05 } })
  ops = await landed(++revision)
  expectEqual('a tile dropped on a photo layer swaps it', `${ops[0].op} ${photos().at(-1)?.id === dropped.id} ${photos().at(-1)?.photoId === magentaCopy}`, 'layer.update true true')

  await inspector.getByRole('button', { name: 'Photo · verify-magenta', exact: true }).first().click()
  await inspector.getByRole('button', { name: 'Replace' }).click()
  await page.getByRole('menuitem', { name: /^From the video/ }).click()
  ops = await landed(++revision)
  await page.getByRole('slider', { name: 'Frame for the photo on slide 3' }).waitFor()
  expectEqual(
    'Replace → From the video turns an upload into a frame, and the frame timeline docks for it',
    `${ops[0].op} ${photos().at(-1)?.id === dropped.id} ${momentOf(photos().at(-1)!.photoId) !== null}`,
    'layer.update true true',
  )
  await page.keyboard.press('Delete')
  await landed(revision + 1)
  await inspector.getByRole('button', { name: 'Photo · verify-magenta', exact: true }).click()
  await page.getByRole('slider', { name: /^Frame for/ }).waitFor({ state: 'detached' })
  ok('selecting the upload again takes the timeline away')

  await page.keyboard.press('PageUp')
  await inspector.getByRole('heading', { name: 'Slide 2', exact: true }).waitFor()
  expectEqual('slide 3’s thumbnail draws its photo layer', await page.locator('[data-slide="3"] [data-layer-box] img[data-slide-photo]').count(), 1)
  expectEqual('slide 3 ends with the magenta upload on top, for Export', `${photos().length} ${slide3().layers.at(-1)?.type} ${photos()[0].photoId === magentaCopy}`, '1 photo true')
  await rail.getByRole('button', { name: 'Uploads' }).click()
}

/**
 * The exported JPEG of each slide with the magenta upload shows it where its layer sits: most of the layer's box is
 * magenta. `jpegOf` reads slide i's exported JPEG.
 */
export async function verifyExportedPhotos(page: Page, conversionId: string, doc: CarouselDoc, jpegOf: (index: number) => Buffer) {
  const [width, height] = [1080, 1080 / { '4:5': 0.8, '1:1': 1, '9:16': 9 / 16 }[doc.aspect]]
  const copies = new Set(d1Rows(`select id from carousel_photo where conversion_id = '${conversionId}' and asset_id = 'as_verifymagenta'`).map((r) => String(r.id)))
  const shown = doc.slides.flatMap((s, index) => s.layers.flatMap((l) => (l.type === 'photo' && copies.has(l.photoId) ? [{ index, l }] : [])))
  expectEqual('the export has the magenta upload on slide 3', shown.map((s) => s.index + 1).join(','), '3')
  for (const { index, l } of shown) {
    const box = { x: l.x * width, y: l.y * height, w: l.w * width, h: l.h * width }
    const share = await page.evaluate(
      async ({ jpeg, box }) => {
        const img = new Image()
        img.src = `data:image/jpeg;base64,${jpeg}`
        await img.decode()
        const canvas = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight })
        const context = canvas.getContext('2d')!
        context.drawImage(img, 0, 0)
        const data = context.getImageData(Math.round(box.x), Math.round(box.y), Math.round(box.w), Math.round(box.h)).data
        let hits = 0
        for (let i = 0; i < data.length; i += 4) if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] > 200) hits++
        return hits / (data.length / 4)
      },
      { jpeg: jpegOf(index).toString('base64'), box },
    )
    expectEqual(`exported slide ${index + 1} shows the photo layer in its box (${Math.round(share * 100)}% magenta, over 80%)`, share > 0.8, true)
  }
}
