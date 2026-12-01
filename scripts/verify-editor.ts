// The carousel editor journey for verify:flow (docs/design/carousel-editor.md, "The editor"), run on the draft the
// flow's conversion just wrote. Every edit is checked twice: on the page, and as a carousel_revision row and the
// document in D1.
import type { Page } from 'playwright-core'
import type { CarouselDoc } from '../src/lib/carousel-doc.ts'
import { FAKE_AI_PORT } from './fake-ai.ts'
import { type Doc, clock, d1Rows, expectEqual, ok, r2Keys, r2Object, shots, until } from './verify-harness.ts'

export async function verifyEditor({ page, base, conversionId }: { page: Page; base: string; conversionId: string }) {
  const carouselId = new URL(page.url()).pathname.split('/').at(-1)!
  const row = () => d1Rows(`select revision, doc from carousel where id = '${carouselId}'`)[0]
  const doc = () => JSON.parse(String(row().doc)) as Doc
  const lastOps = () => JSON.parse(String(d1Rows(`select ops from carousel_revision where carousel_id = '${carouselId}' order by revision desc limit 1`)[0].ops)) as { op: string }[]
  // An edit is one revision: wait for it to land, then return the document and the ops it was sent as.
  const landed = async (revision: number) => {
    await until(`revision ${revision}`, () => (Number(row().revision) >= revision ? true : null), 15_000)
    expectEqual(`one gesture, one revision (${revision})`, Number(row().revision), revision)
    return { doc: doc(), ops: lastOps().map((o) => o.op).join(',') }
  }
  const saved = () => page.locator('header [role=status]:visible').filter({ hasText: /^Saved$/ }).waitFor()
  const canvas = page.locator('[data-canvas]')
  const layer = (text: string) => canvas.getByRole('button', { name: `Text: ${text}` })
  let revision = Number(row().revision)
  const start = doc()

  const [draftRow] = d1Rows(`select status, revision, attempt, model, progress, json_array_length(doc, '$.slides') as slides from carousel where conversion_id = '${conversionId}'`)
  expectEqual(
    'D1 holds one carousel, a draft at revision 1 by Haiku, its progress cleared',
    JSON.stringify(draftRow),
    JSON.stringify({ status: 'draft', revision: 1, attempt: 1, model: 'claude-haiku-5-5', progress: null, slides: draftRow?.slides }),
  )
  const designed = JSON.parse(String(row().doc)) as CarouselDoc
  expectEqual(
    'slide 1 fell back to its beat as text, and slide 2 is html layers: a fade, a headline, a badge, a card of another moment and a person slot',
    designed.slides
      .slice(0, 2)
      .map((s) => s.layers.map((l) => (l.type === 'html' ? l.name : l.type)).join('+'))
      .join(' | '),
    'text | Fade+Headline+Badge+Card+Person slot',
  )
  const card = designed.slides[1].layers.find((l) => l.type === 'html' && l.name === 'Card')
  const cardPhoto = card?.type === 'html' ? /src="photo:([^"]+)"/.exec(card.html)?.[1] : undefined
  expectEqual(
    "the card's frame:MS became a photo of the conversion, cut into R2",
    d1Rows(`select count(*) as n from carousel_photo where id = '${cardPhoto}' and conversion_id = '${conversionId}'`)[0]?.n,
    1,
  )
  const photos = d1Rows(`select id, r2_key as key from carousel_photo where conversion_id = '${conversionId}' and origin = 'frame'`)
  expectEqual(
    'every slide photo is a JPEG frame in the local R2 bucket under the conversion',
    photos.map((p) => `${String(p.key).startsWith(`brands/`) && String(p.key).includes(`/conversions/${conversionId}/photos/`)} ${r2Object(String(p.key)).subarray(0, 2).toString('hex')}`).join(' '),
    photos.map(() => 'true ffd8').join(' '),
  )
  const photoPath = `/api/conversions/${conversionId}/photos/${String(photos[0]?.id)}`
  const photo = await page.request.get(base + photoPath)
  expectEqual('the photo route serves the JPEG with a long private cache', `${photo.status()} ${photo.headers()['cache-control']}`, '200 private, max-age=31536000, immutable')
  expectEqual('a request without a session gets 404 for a photo', (await fetch(base + photoPath)).status, 404)

  await canvas.waitFor()
  expectEqual(
    'the editor opens on the draft: its title, and every slide on the canvas on its photo from the photo route',
    await page
      .waitForFunction(
        (n) => {
          const imgs = [...document.querySelectorAll('[data-workspace] img[data-slide-photo]')] as HTMLImageElement[]
          return imgs.length === n && imgs.every((i) => i.naturalWidth > 0)
        },
        start.slides.length,
        { timeout: 15_000 },
      )
      .then(async () =>
        [
          await page.getByLabel('Carousel title').inputValue(),
          ...(await page.locator('[data-workspace] img[data-slide-photo]').evaluateAll((imgs) => imgs.map((i) => new URL((i as HTMLImageElement).src).pathname))).sort(),
        ].join(' '),
      ),
    [start.title, ...start.slides.map((s) => `/api/conversions/${conversionId}/photos/${s.photo!.photoId}`).sort()].join(' '),
  )
  expectEqual(
    "slide 2's html layers draw on the canvas, its card's photo loaded from the photo route",
    await page
      .waitForFunction(() => document.querySelector<HTMLImageElement>('[data-slide="2"] [data-layer-box] img')?.naturalWidth, null, { timeout: 15_000 })
      .then(() => page.locator('[data-slide="2"] [data-layer-box] img').evaluate((i: HTMLImageElement) => new URL(i.src).pathname)),
    `/api/conversions/${conversionId}/photos/${cardPhoto}`,
  )
  const glendy = page.getByRole('complementary', { name: 'Glendy' })
  expectEqual(
    "Glendy's panel takes the nav's place and sums up the draft, naming the slide with a person slot",
    `${await glendy.getByText(`Your draft is ready: ${designed.slides.length} slides`).count()} ${await glendy.getByText('Slide 2 has a person slot').count()} ${await page.getByRole('navigation', { name: 'App' }).isVisible()}`,
    '1 1 false',
  )
  await shots(page, 'editor')
  await glendy.getByRole('button', { name: 'Back to the app menu' }).click()
  await page.getByRole('navigation', { name: 'App' }).waitFor()
  await page.getByRole('button', { name: 'Back to Glendy' }).click()
  await glendy.waitFor()
  ok("Back swaps the app's nav into the panel's place, and Back to Glendy swaps it back")

  await page.getByRole('toolbar', { name: 'Add to slide' }).getByRole('button', { name: 'Text' }).click()
  let edit = await landed(++revision)
  expectEqual('Text adds a text layer to the current slide as one layer.add', `${edit.ops} ${edit.doc.slides[0].layers.at(-1)?.text}`, 'layer.add Your words here')
  const added = edit.doc.slides[0].layers.at(-1)!

  await layer('Your words here').dblclick()
  await canvas.getByRole('textbox', { name: 'Text' }).waitFor()
  await page.keyboard.type('Ship it')
  await page.keyboard.press('Escape')
  edit = await landed(++revision)
  expectEqual('typing in place and pressing Esc saves the words as one layer.update', `${edit.ops} ${edit.doc.slides[0].layers.at(-1)?.text}`, 'layer.update Ship it')

  const box = (await layer('Ship it').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width / 2 - i * 4, box.y + box.height / 2 - i * 12)
  await page.mouse.up()
  edit = await landed(++revision)
  const moved = edit.doc.slides[0].layers.at(-1)!
  expectEqual('dragging the text moves it up as one layer.update on release', `${edit.ops} ${moved.y < added.y} ${moved.x !== added.x || moved.y !== added.y}`, 'layer.update true true')

  await layer('Ship it').click()
  await page.getByRole('radiogroup', { name: 'Text color' }).getByRole('radio', { name: '#facc15' }).click()
  edit = await landed(++revision)
  expectEqual('picking a swatch in the layer panel sets the text color', `${edit.ops} ${edit.doc.slides[0].layers.at(-1)?.color}`, 'layer.update #facc15')

  const zoom = page.getByRole('group', { name: 'Zoom' })
  for (let i = 0; i < 5; i++) await zoom.getByRole('button', { name: 'Zoom out' }).click()
  await page.getByRole('button', { name: 'Add slide' }).click()
  edit = await landed(++revision)
  const [a, fresh] = edit.doc.slides
  expectEqual(
    'Add slide puts a slide after the current one, on its photo, with "Your words here"',
    `${edit.ops} ${edit.doc.slides.length} ${fresh.photo!.photoId === a.photo!.photoId} ${fresh.layers[0]?.text}`,
    `slide.add ${start.slides.length + 1} true Your words here`,
  )
  await zoom.getByRole('button', { name: 'Fit' }).click()
  const inspector = page.getByRole('region', { name: 'Inspector' })
  await inspector.getByRole('button', { name: 'Duplicate slide', exact: true }).click()
  edit = await landed(++revision)
  const copy = edit.doc.slides[2]
  expectEqual('Duplicate puts a copy with new ids after it', `${edit.ops} ${edit.doc.slides.length} ${copy.id !== fresh.id} ${copy.layers[0]?.text}`, `slide.add ${start.slides.length + 2} true Your words here`)
  await page.keyboard.press('Alt+ArrowLeft')
  edit = await landed(++revision)
  expectEqual('⌥← moves the slide left', `${edit.ops} ${edit.doc.slides.slice(0, 3).map((s) => s.id).join()}`, `slide.move ${[a.id, copy.id, fresh.id].join()}`)
  if (process.env.VERIFY_SHOTS) await inspector.screenshot({ path: `${process.env.VERIFY_SHOTS}/editor-inspector.png` })
  await inspector.getByRole('button', { name: 'Delete slide', exact: true }).click()
  edit = await landed(++revision)
  expectEqual('Delete removes it', `${edit.ops} ${edit.doc.slides.map((s) => s.id).join()}`, `slide.remove ${[a.id, fresh.id, ...start.slides.slice(1).map((s) => s.id)].join()}`)

  await page.getByRole('combobox', { name: 'Slide shape' }).selectOption('1:1')
  edit = await landed(++revision)
  expectEqual('the slide shape control sets the aspect', `${edit.ops} ${edit.doc.aspect}`, 'doc.setAspect 1:1')

  const firstText = start.slides[0].layers.find((l) => l.type === 'text')!
  // Slide 1 is off screen to the left by now; Page Up makes it current and pans it into view.
  await page.locator('body').click({ position: { x: 1, y: 1 } })
  await page.keyboard.press('PageUp')
  await layer(firstText.text!).click()
  const textField = page.getByRole('region', { name: 'Inspector' }).getByRole('textbox', { name: 'Text', exact: true })
  expectEqual("one click on slide 1's text opens its words in the layer panel", await textField.inputValue(), firstText.text)
  await textField.fill('Rewritten in the panel')
  await page.keyboard.press('Tab')
  edit = await landed(++revision)
  expectEqual("the layer panel's Text field writes its text layer", `${edit.ops} ${edit.doc.slides[0].layers.find((l) => l.id === firstText.id)?.text}`, 'layer.update Rewritten in the panel')
  await saved()

  await page.reload()
  await canvas.waitFor()
  expectEqual(
    'after a reload the editor shows every change: the shape, the words, the moved yellow text',
    [
      await page.getByRole('combobox', { name: 'Slide shape' }).inputValue(),
      await layer('Rewritten in the panel').count(),
      await layer('Ship it').evaluate((el) => getComputedStyle(el.querySelector('div')!).color),
    ].join(' '),
    '1:1 1 rgb(250, 204, 21)',
  )

  await page.getByRole('button', { name: 'Undo' }).click()
  edit = await landed(++revision)
  const undone = d1Rows(`select undoes from carousel_revision where carousel_id = '${carouselId}' and revision = ${revision}`)[0].undoes
  expectEqual(
    'Undo asks the server: a new revision that undoes the text edit, and the page shows the old words',
    `${undone} ${edit.doc.slides[0].layers.find((l) => l.id === firstText.id)?.text} ${await layer(firstText.text!).count()}`,
    `${revision - 1} ${firstText.text} 1`,
  )
  await page.getByRole('button', { name: 'Redo' }).click()
  edit = await landed(++revision)
  expectEqual(
    'Redo undoes the undo: the words come back',
    `${edit.doc.slides[0].layers.find((l) => l.id === firstText.id)?.text} ${await layer('Rewritten in the panel').count()}`,
    'Rewritten in the panel 1',
  )

  const was = edit.doc.slides[0].photo!.timeMs ?? 0
  const handle = page.getByRole('slider', { name: 'Frame for slide 1' })
  await handle.focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  const target = was + 3000
  await page.getByText(`Previewing ${clock(target)}`).waitFor()
  expectEqual(
    'arrow keys on the frame handle preview a moment from the source video inside the slide, and save nothing',
    `${await canvas.locator('video[data-preview]').count()} ${Number(row().revision)} ${(await handle.getAttribute('aria-valuetext'))?.startsWith(`${clock(target)}: `)}`,
    `1 ${revision} true`,
  )
  await shots(page, 'editor-preview')
  await page.getByRole('button', { name: 'Use this moment' }).click()
  edit = await landed(revision + 1)
  const [frame] = d1Rows(`select id, time_ms as timeMs from carousel_photo where conversion_id = '${conversionId}' and origin = 'frame' and time_ms between ${target - 100} and ${target}`)
  expectEqual(
    'Use this moment cuts that frame into a carousel_photo row and sets it on the slide as one slide.setPhoto',
    `${edit.ops} ${edit.doc.slides[0].photo!.photoId === frame?.id} ${edit.doc.slides[0].photo!.timeMs === frame?.timeMs}`,
    'slide.setPhoto true true',
  )
  await page.waitForFunction(() => !document.querySelector('[data-canvas] video[data-preview]'), null, { timeout: 15_000 })
  expectEqual(
    'the preview gives way to the new photo once it has loaded',
    await canvas.locator('img').evaluate((i: HTMLImageElement) => `${new URL(i.src).pathname.split('/').at(-1)} ${i.naturalWidth > 0} ${getComputedStyle(i).visibility}`),
    `${String(frame?.id)} true visible`,
  )
  await shots(page, 'editor-new-frame')

  // A second carousel whose draft failed: the state a CAROUSEL run leaves when the model call fails. The UI has no way to
  // start a second carousel, so it goes straight into D1, newer than the first.
  const versionId = crypto.randomUUID()
  d1Rows(
    `insert into carousel (id, conversion_id, brand_id, created_by_user_id, status, attempt, error_code, title, revision, doc, created_at, updated_at) select '${versionId}', conversion_id, brand_id, created_by_user_id, 'failed', 1, 'script_failed', '', 0, null, created_at + 1, updated_at from carousel where id = '${carouselId}'`,
  )
  await page.goto(`${base}/carousels/${conversionId}/${versionId}`)
  await page.getByRole('alert').getByText("Glendy couldn't write a script for this video.", { exact: false }).waitFor()
  expectEqual(
    'a failed draft shows the editor shell with the error, Try again and the bean line, and no edit controls',
    `${await page.getByRole('button', { name: 'Try again' }).count()} ${await page.getByText('Even beans have off days.').count()} ${await page.getByRole('button', { name: 'Export' }).count()}`,
    '1 1 0',
  )
  await shots(page, 'editor-failed')
  // Each slide's design takes 3 s, so the loading screen can be seen mid-build.
  await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/slide-delay?ms=3000`, { method: 'POST' })
  await page.getByRole('button', { name: 'Try again' }).click()
  const chip = page.locator('header [role=status]')
  await chip.filter({ hasText: 'Building · 2 of 3' }).waitFor({ timeout: 60_000 })
  const panel = page.getByRole('complementary', { name: 'Glendy' })
  expectEqual(
    'while it builds, the steps and the outline show live: the outline written, slide 2 under way, slide 1 drawn with its layer',
    [
      (await panel.getByRole('list', { name: 'Progress' }).locator('[aria-current=step]').innerText()).split('\n')[0],
      await panel.getByRole('heading', { name: 'Outline' }).count(),
      await page.getByRole('img', { name: 'Slide 1' }).locator('[data-layer-box]').count(),
      await page.getByRole('button', { name: 'Export' }).isDisabled(),
    ].join(' | '),
    'Build slide 2 of 3 | 1 | 1 | true',
  )
  await shots(page, 'editor-generating')
  await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/slide-delay?ms=0`, { method: 'POST' })
  await canvas.waitFor({ timeout: 90_000 })
  expectEqual(
    'Try again writes the draft again under a new attempt, and the editor opens on it',
    JSON.stringify(d1Rows(`select status, attempt, revision from carousel where id = '${versionId}'`)[0]),
    JSON.stringify({ status: 'draft', attempt: 2, revision: 1 }),
  )

  const size = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  const tools = page.getByRole('toolbar', { name: 'Tools' })
  await tools.waitFor()
  await tools.getByRole('button', { name: 'Frame' }).click()
  await page.getByRole('region', { name: 'Frame' }).getByRole('slider', { name: 'Frame for slide 1' }).waitFor()
  ok('at 390px the bottom tool bar opens the Frame sheet with the timeline')
  await shots(page, 'editor-phone-frame')
  await tools.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('region', { name: 'Edit' }).getByRole('region', { name: 'Inspector' }).waitFor()
  ok('and the Edit sheet with the inspector')
  await shots(page, 'editor-phone-edit')
  if (size) await page.setViewportSize(size)
  return { carouselId, versionId }
}

/** The conversion's slide photos and its carousels' R2 prefixes, taken before Delete removes the rows that name them. */
export function heldInR2(conversionId: string) {
  const photoKeys = d1Rows(`select r2_key as key from carousel_photo where conversion_id = '${conversionId}' and origin = 'frame'`).map((p) => String(p.key))
  const prefixes = d1Rows(`select id, brand_id as brandId from carousel where conversion_id = '${conversionId}'`).map((c) => `brands/${String(c.brandId)}/carousels/${String(c.id)}/`)
  expectEqual('before Delete the carousels hold files in R2 (exports, zip, doc)', prefixes.flatMap(r2Keys).length > 0, true)
  return { photoKeys, prefixes }
}

const gone = (key: string) => {
  try {
    r2Object(key)
    return false
  } catch {
    return true
  }
}

export function verifyR2Cleared({ photoKeys, prefixes }: ReturnType<typeof heldInR2>) {
  expectEqual('Delete also removes the slide photos from R2', photoKeys.every(gone), true)
  expectEqual('Delete also removes every carousel export, zip and doc from R2', JSON.stringify(prefixes.flatMap(r2Keys)), '[]')
}
