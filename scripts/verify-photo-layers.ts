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
import { covers, placePhoto } from '../src/lib/carousel-geometry.ts'
import { clock, state, d1Rows, expectEqual, ok, r2Object, shot, until } from './verify-harness.ts'

type Ids = { page: Page; base: string; conversionId: string; carouselId: string }

/** The solid-color uploads, by file name: magenta landscape, cyan portrait. */
export const UPLOADS = { magenta: { rgb: [255, 0, 255], width: 800, height: 600 }, cyan: { rgb: [0, 255, 255], width: 600, height: 800 } } as const

/** Saves a PNG, mostly one color, as a ready upload of the carousel's brand, as the Uploads route would, and returns its asset id. */
async function seedUpload(page: Page, brandId: string, userId: string, name: keyof typeof UPLOADS) {
  const { rgb, width, height } = UPLOADS[name]
  const png = await page.evaluate(
    async ({ rgb, width, height }) => {
      const canvas = Object.assign(document.createElement('canvas'), { width, height })
      const context = canvas.getContext('2d')!
      context.fillStyle = `rgb(${rgb.join(',')})`
      context.fillRect(0, 0, width, height)
      // A thin inset border and a dot in one corner, under 10% of the picture, so a crop or a turn shows in a screenshot.
      context.strokeStyle = 'white'
      context.lineWidth = 12
      context.strokeRect(40, 40, width - 80, height - 80)
      context.fillStyle = '#facc15'
      context.beginPath()
      context.arc(150, 150, 50, 0, Math.PI * 2)
      context.fill()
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

  await verifyResizeTurnCrop(page, { landed, revision: Number(row().revision), photo: () => photos()[0] })

  await page.keyboard.press('PageUp')
  await inspector.getByRole('heading', { name: 'Slide 2', exact: true }).waitFor()
  expectEqual('slide 3’s thumbnail draws its photo layer', await page.locator('[data-slide="3"] [data-layer-box] img[data-slide-photo]').count(), 1)
  expectEqual('slide 3 ends with the magenta upload on top, for Export', `${photos().length} ${slide3().layers.at(-1)?.type} ${photos()[0].photoId === magentaCopy}`, '1 photo true')
  await rail.getByRole('button', { name: 'Uploads' }).click()
}

type Point = { x: number; y: number }

/**
 * Resize, turn and crop on slide 3's photo, like Canva: the transform box's corners, sides and turn handle, then crop
 * mode from a double-click, Enter and the Crop button. Each gesture saves one layer.update; the layer ends unturned.
 */
async function verifyResizeTurnCrop(
  page: Page,
  { landed, revision, photo }: { landed: (revision: number) => Promise<{ op: string; patch?: object }[]>; revision: number; photo: () => PhotoLayer },
) {
  const slide = page.locator('[data-slide="3"]')
  const center = async (selector: string) => {
    const b = (await slide.locator(selector).first().boundingBox())!
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  const dragBy = async (from: Point, to: Point) => {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 10 })
    await page.mouse.up()
  }
  const keys = (ops: { patch?: object }[]) => Object.keys(ops[0]?.patch ?? {}).sort().join(',')
  const picture = () => slide.locator('[data-layer][aria-pressed="true"] img[data-slide-photo]')
  const near = (a: number, b: number, eps: number) => Math.abs(a - b) < eps
  const ratio = UPLOADS.magenta.width / UPLOADS.magenta.height

  expectEqual(
    'a selected photo gets Canva’s box: four corners, four sides and a turn handle, drawn outside the slide’s clip',
    `${await slide.locator('[data-transform] [data-handle]').count()} ${await slide.locator('[data-transform] [data-handle="turn"]').count()}`,
    '9 1',
  )
  await shot(page, 'photo-transform')

  let before = photo()
  let at = await center('[data-handle="bottom-right"]')
  await dragBy(at, { x: at.x + 40, y: at.y + 30 })
  let ops = await landed(++revision)
  let after = photo()
  expectEqual(
    'a corner scales the photo and keeps its shape and its opposite corner: one layer.update of x, y, w and h',
    `${ops[0].op} ${keys(ops)} ${after.w > before.w} ${near(after.w / after.h, before.w / before.h, 0.01)} ${near(after.x, before.x, 0.002)} ${near(after.y, before.y, 0.002)}`,
    'layer.update h,w,x,y true true true true',
  )

  before = after
  const left = (await picture().boundingBox())!.x
  at = await center('[data-handle="right"]')
  await dragBy(at, { x: at.x - 30, y: at.y })
  ops = await landed(++revision)
  after = photo()
  expectEqual(
    'a side crops the photo, as in Canva: the frame narrows, its height stays, and the picture stays where it was',
    `${ops[0].op} ${keys(ops)} ${after.w < before.w} ${after.h === before.h} ${near((await picture().boundingBox())!.x, left, 1.5)}`,
    'layer.update crop,h,w,x,y true true true',
  )

  const c = await center('[data-layer][aria-pressed="true"]')
  at = await center('[data-handle="turn"]')
  // A quarter turn clockwise around the photo's center, which snaps to 90°.
  await dragBy(at, { x: c.x - (at.y - c.y) + 2, y: c.y + (at.x - c.x) })
  ops = await landed(++revision)
  expectEqual('the turn handle turns the photo, snapping to 90°, as one layer.update of rotation', `${ops[0].op} ${keys(ops)} ${photo().rotation}`, 'layer.update rotation 90')
  await shot(page, 'photo-turned')
  await page.keyboard.press('ControlOrMeta+z')
  await landed(++revision)
  expectEqual('Undo turns it back', photo().rotation, 0)

  before = photo()
  await slide.locator('[data-layer][aria-pressed="true"]').dblclick()
  await slide.locator('[data-crop]').waitFor()
  expectEqual(
    'a double-click opens crop mode: the whole picture past the frame, Done, and no transform box',
    `${await slide.getByRole('button', { name: 'Done' }).count()} ${await slide.locator('[data-transform]').count()} ${await slide.locator('[data-crop] [data-handle^="crop-"]').count()} ${await slide.locator('[data-crop] [data-handle^="photo-"]').count()}`,
    '1 0 8 5',
  )
  at = await center('[data-handle="crop-left"]')
  await dragBy(at, { x: at.x + 25, y: at.y })
  const pc = await center('[data-crop-photo]')
  at = await center('[data-handle="photo-turn"]')
  // An eighth of a turn around the picture's center, which snaps to 45°.
  const r = { x: at.x - pc.x, y: at.y - pc.y }
  await dragBy(at, { x: pc.x + (r.x - r.y) * Math.SQRT1_2, y: pc.y + (r.x + r.y) * Math.SQRT1_2 })
  expectEqual('nothing saves while cropping', await slide.locator('[data-crop]').count(), 1)
  await shot(page, 'photo-crop-mode')
  await slide.getByRole('button', { name: 'Done' }).click()
  ops = await landed(++revision)
  after = photo()
  expectEqual(
    'Done saves the crop once: the frame narrower from its left side, the picture turned 45° and still covering it, as one layer.update',
    `${ops[0].op} ${keys(ops)} ${after.w < before.w} ${after.x > before.x} ${after.crop.rotation} ${covers(placePhoto(after.crop, ratio, after.w * 1000, after.h * 1000), after.w * 1000, after.h * 1000)} ${await slide.locator('[data-crop]').count()}`,
    'layer.update crop,h,w,x,y true true 45 true 0',
  )
  await shot(page, 'photo-cropped')

  await page.keyboard.press('Enter')
  await slide.locator('[data-crop]').waitFor()
  await page.keyboard.press('Escape')
  await slide.locator('[data-crop]').waitFor({ state: 'detached' })
  expectEqual('Enter opens crop mode and Esc leaves it, keeping the photo selected and saving nothing untouched', `${await slide.locator('[data-layer][aria-pressed="true"]').count()}`, '1')
  await page.getByRole('region', { name: 'Inspector' }).getByRole('button', { name: 'Crop', exact: true }).click()
  await slide.locator('[data-crop]').waitFor()
  await slide.getByRole('button', { name: 'Done' }).click()
  await slide.locator('[data-crop]').waitFor({ state: 'detached' })
  await landed(revision)
  ok('the photo panel’s Crop button opens crop mode too')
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
