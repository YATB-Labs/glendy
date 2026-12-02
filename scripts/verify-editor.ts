// The carousel editor journey for verify:flow (docs/design/carousel-editor.md, "The editor"), run on the draft the
// flow's conversion just wrote. Every edit is checked twice: on the page, and as a carousel_revision row and the
// document in D1.
import type { Page } from 'playwright-core'
import type { CarouselDoc } from '../src/lib/carousel-doc.ts'
import { jpegSize } from '../src/lib/jpeg.ts'
import { FAKE_AI_PORT, type FakeAiRequest } from './fake-ai.ts'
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
    'the draft is three slides with no photo, each drawn in html layers, slides 1 and 3 with a person placeholder',
    designed.slides.map((s) => `${s.photo} ${s.layers.map((l) => (l.type === 'html' ? `${l.name}${l.role ? `(${l.role})` : ''}` : l.type)).join('+')}`).join(' | '),
    'null Background+Headline+Person(person) | null Background+Headline+Badge | null Background+Headline+Person(person)',
  )
  const brandId = String(d1Rows(`select brand_id as brandId from carousel where id = '${carouselId}'`)[0].brandId)
  const messages = d1Rows(
    `select m.seq, m.role, m.content, c.title from carousel_message m join carousel_conversation c on c.id = m.conversation_id where c.carousel_id = '${carouselId}' and c.parent_id is null order by m.seq`,
  )
  expectEqual(
    'the lead\'s run is saved as the carousel\'s first conversation, "Convert to carousel": the request, then seven turns of answers and tool results',
    `${messages[0]?.title} ${messages.map((m) => `${m.seq}${String(m.role)[0]}`).join(' ')}`,
    `Convert to carousel ${Array.from({ length: 15 }, (_, i) => `${i}${i % 2 ? 'a' : 'u'}`).join(' ')}`,
  )
  const threads = d1Rows(
    `select c.id, c.title, c.parent_id as parentId, c.slide_index as slideIndex, (select group_concat(s, ' ') from (select m.seq || substr(m.role, 1, 1) as s from carousel_message m where m.conversation_id = c.id order by m.seq)) as seqs from carousel_conversation c where c.carousel_id = '${carouselId}' and c.parent_id is not null order by c.created_at, c.id`,
  )
  expectEqual(
    "the lead handed every slide to slide designers and sent slide 3 back once: four threads under its conversation, each the handoff, then a write, a render and done, with slide 1's fix after its render",
    threads.map((t) => `${t.title}@${t.slideIndex}${t.parentId === `draft-${carouselId}` ? '' : ' (orphan)'}: ${t.seqs}`).join(' | '),
    [`Slide 1@0: 0u 1a 2u 3a 4u 5a 6u 7a 8u`, ...['Slide 2@1', 'Slide 3@2', 'Slide 3, round 2@2'].map((t) => `${t}: 0u 1a 2u 3a 4u 5a 6u`)].join(' | '),
  )
  const slideOne = d1Rows(`select seq, content from carousel_message where conversation_id = '${threads[0]?.id}' order by seq`)
  expectEqual(
    'Glendy found the style the request named: list_styles, then get_style for it, answered with its instructions and its reference image as an R2 key',
    [String(messages[1]?.content).includes('"list_styles"'), String(messages[3]?.content).includes('"get_style"'), /<style_instructions>[\s\S]*"key":"brands\/[^"]+\/styles\//.test(String(messages[4]?.content))].join(' '),
    'true true true',
  )
  expectEqual(
    "the sanitizer took the image, the class and the url() out of slide 1's designer's first write, and told the model",
    String(slideOne[2]?.content).includes('The sanitizer took out <img>, the class attribute, the src attribute, url(...) in a style.'),
    true,
  )
  const renders = r2Keys(`brands/${brandId}/carousels/${carouselId}/drafts/1/`).map((key) => ({ key, size: ((s) => `${s?.width}x${s?.height}`)(jpegSize(r2Object(key))) }))
  const slideRenders = renders.filter((r) => r.size === '1080x1350')
  const sheet = renders.find((r) => r.size !== '1080x1350')
  expectEqual(
    'render_slide drew each designer its slide, and render_carousel all three slides in a row of 300 px tiles, each from the progress in the local Chrome, kept as a JPEG in R2 under the carousel, and named by the conversation',
    `${slideRenders.length} ${sheet?.size} ${slideRenders.some((r) => String(slideOne[4]?.content).includes(r.key))} ${String(messages[10]?.content).includes(String(sheet?.key))}`,
    '4 996x459 true true',
  )
  const requests = ((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as FakeAiRequest[]).flatMap((r) => (r.provider === 'anthropic' ? [r] : []))
  const turns = requests.filter((r) => r.slide === null).slice(-7)
  expectEqual(
    "each lead turn sends strict tools, turn 3 on sees the style's reference and turn 6 on the whole carousel as images, and every turn after the first reads the cached prefix",
    turns.map((t) => `${t.turn}:${t.strict}:${t.resultImages}:${t.cacheRead > 0}`).join(' '),
    '1:true:0:false 2:true:0:true 3:true:1:true 4:true:1:true 5:true:1:true 6:true:2:true 7:true:2:true',
  )
  // Slides 2 and 3 start together, so their order in the log is not fixed.
  const designers = requests.filter((r) => r.slide !== null && r.turn === 1).sort((a, b) => Number(a.slide) - Number(b.slide))
  expectEqual(
    "each slide designer's first turn sends strict tools and the style's words and reference in its handoff, and the designers after slide 1's, which starts first, read their shared handoff from the cache",
    designers.map((t) => `${t.slide}:${t.strict}:${t.style?.includes('<style_instructions>') ?? false}:${t.styleImages}:${t.cacheRead > 0}`).join(' '),
    '0:true:true:1:false 1:true:true:1:true 2:true:true:1:true 2:true:true:1:true',
  )

  await canvas.waitFor()
  expectEqual(
    'the editor opens on the draft: its title, and every slide drawn from its layers with no photo',
    `${await page.getByLabel('Carousel title').inputValue()} ${await page.locator('[data-workspace] [data-slide]').count()} ${await page.locator('[data-workspace] img[data-slide-photo]').count()}`,
    `${start.title} ${start.slides.length} 0`,
  )
  const glendy = page.getByRole('complementary', { name: 'Glendy' })
  expectEqual(
    "Glendy's panel takes the nav's place with the conversation that wrote the draft, the style it read, one row per slide with its trail, its handoff, its look at the whole carousel, its summary, and the slides with a person placeholder",
    [
      await glendy.getByText('Turn this video into an Instagram carousel in my style, Verify voice.').count(),
      await glendy.getByText('Read your style: Verify voice').count(),
      await glendy.getByText('designed · checked · fixed: headline overflowed', { exact: true }).count(),
      await glendy.getByText('Handed 3 slides to designers').count(),
      await glendy.getByText('designed · checked · sent back · fixed: bigger quote · checked', { exact: true }).count(),
      await glendy.getByText('Looked at the whole carousel').count(),
      await glendy.getByText('Three slides: a hook with you on it').count(),
      await glendy.getByText(`Your draft is ready: ${designed.slides.length} slides`).count(),
      await glendy.getByText('Slides 1 and 3 have a person placeholder for your photo.').count(),
      await page.getByRole('navigation', { name: 'App' }).isVisible(),
    ].join(' '),
    '1 1 1 1 1 1 1 1 1 false',
  )
  const slide3 = glendy.getByRole('button', { name: /^Slide 3 ·/ })
  await slide3.click()
  await glendy.getByRole('region', { name: 'Round 2' }).getByText('Checked the slide').waitFor()
  expectEqual(
    "clicking a designer's slide row opens its rounds inline: each designer's steps and notes, round 2 under the lead's feedback",
    [
      await slide3.getAttribute('aria-expanded'),
      (await glendy.getByRole('region', { name: /^Round/ }).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).join(' / '),
    ].join(' | '),
    'true | Round 1 Designed the slide Checked the slide Slide 3 follows the look. / Round 2: Make the quote bigger. Making the quote bigger. Fixed the slide: bigger quote Checked the slide Slide 3 follows the look.',
  )
  await glendy.getByRole('region', { name: 'Round 2' }).scrollIntoViewIfNeeded()
  await shots(page, 'editor')
  await slide3.press('Enter')
  expectEqual('Enter on the row closes it again', `${await slide3.getAttribute('aria-expanded')} ${await glendy.getByRole('region', { name: /^Round/ }).count()}`, 'false 0')
  await glendy.getByRole('button', { name: 'Back to the app menu' }).click()
  await page.getByRole('navigation', { name: 'App' }).waitFor()
  await page.getByRole('button', { name: 'Back to Glendy' }).click()
  await glendy.waitFor()
  ok("Back swaps the app's nav into the panel's place, and Back to Glendy swaps it back")

  const handle = page.getByRole('slider', { name: 'Frame for slide 1' })
  await handle.focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
  const target = 3000
  await page.getByText(`Previewing ${clock(target)}`).waitFor()
  expectEqual(
    'a slide with no photo still has the frame timeline: arrow keys preview a moment from the source video inside the slide, and save nothing',
    `${await canvas.locator('video[data-preview]').count()} ${Number(row().revision)} ${(await handle.getAttribute('aria-valuetext'))?.startsWith(`${clock(target)}: `)}`,
    `1 ${revision} true`,
  )
  await shots(page, 'editor-preview')
  await page.getByRole('button', { name: 'Use this moment' }).click()
  let edit = await landed(++revision)
  const [frame] = d1Rows(`select id, time_ms as timeMs from carousel_photo where conversion_id = '${conversionId}' and origin = 'frame' and time_ms between ${target - 100} and ${target}`)
  expectEqual(
    'Use this moment cuts that frame into a carousel_photo row and adds it to the slide as one slide.setPhoto',
    `${edit.ops} ${edit.doc.slides[0].photo?.photoId === frame?.id} ${edit.doc.slides[0].photo?.timeMs === frame?.timeMs}`,
    'slide.setPhoto true true',
  )
  await page.waitForFunction(() => !document.querySelector('[data-canvas] video[data-preview]'), null, { timeout: 15_000 })
  expectEqual(
    'the preview gives way to the new photo once it has loaded',
    await canvas.locator('img').evaluate((i: HTMLImageElement) => `${new URL(i.src).pathname.split('/').at(-1)} ${i.naturalWidth > 0} ${getComputedStyle(i).visibility}`),
    `${String(frame?.id)} true visible`,
  )
  await shots(page, 'editor-new-frame')
  const photos = d1Rows(`select id, r2_key as key from carousel_photo where conversion_id = '${conversionId}' and origin = 'frame'`)
  expectEqual(
    'the slide photo is a JPEG frame in the local R2 bucket under the conversion',
    photos.map((p) => `${String(p.key).startsWith(`brands/`) && String(p.key).includes(`/conversions/${conversionId}/photos/`)} ${r2Object(String(p.key)).subarray(0, 2).toString('hex')}`).join(' '),
    'true ffd8',
  )
  const photoPath = `/api/conversions/${conversionId}/photos/${String(photos[0]?.id)}`
  const photo = await page.request.get(base + photoPath)
  expectEqual('the photo route serves the JPEG with a long private cache', `${photo.status()} ${photo.headers()['cache-control']}`, '200 private, max-age=31536000, immutable')
  expectEqual('a request without a session gets 404 for a photo', (await fetch(base + photoPath)).status, 404)

  await page.getByRole('toolbar', { name: 'Add to slide' }).getByRole('button', { name: 'Text' }).click()
  edit = await landed(++revision)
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
    `${edit.ops} ${edit.doc.slides.length} ${fresh.photo?.photoId === a.photo?.photoId && Boolean(fresh.photo)} ${fresh.layers[0]?.text}`,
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

  // Slide 1 is off screen to the left by now; Page Up makes it current and pans it into view.
  await page.locator('body').click({ position: { x: 1, y: 1 } })
  await page.keyboard.press('PageUp')
  await layer('Ship it').click()
  const textField = page.getByRole('region', { name: 'Inspector' }).getByRole('textbox', { name: 'Text', exact: true })
  expectEqual("one click on slide 1's text opens its words in the layer panel", await textField.inputValue(), 'Ship it')
  await textField.fill('Rewritten in the panel')
  await page.keyboard.press('Tab')
  edit = await landed(++revision)
  expectEqual("the layer panel's Text field writes its text layer", `${edit.ops} ${edit.doc.slides[0].layers.find((l) => l.id === added.id)?.text}`, 'layer.update Rewritten in the panel')
  await saved()

  await page.reload()
  await canvas.waitFor()
  expectEqual(
    'after a reload the editor shows every change: the shape, the words, the moved yellow text',
    [
      await page.getByRole('combobox', { name: 'Slide shape' }).inputValue(),
      await layer('Rewritten in the panel').evaluate((el) => getComputedStyle(el.querySelector('div')!).color),
    ].join(' '),
    '1:1 rgb(250, 204, 21)',
  )

  await page.getByRole('button', { name: 'Undo' }).click()
  edit = await landed(++revision)
  const undone = d1Rows(`select undoes from carousel_revision where carousel_id = '${carouselId}' and revision = ${revision}`)[0].undoes
  expectEqual(
    'Undo asks the server: a new revision that undoes the text edit, and the page shows the old words',
    `${undone} ${edit.doc.slides[0].layers.find((l) => l.id === added.id)?.text} ${await layer('Ship it').count()}`,
    `${revision - 1} Ship it 1`,
  )
  await page.getByRole('button', { name: 'Redo' }).click()
  edit = await landed(revision + 1)
  expectEqual(
    'Redo undoes the undo: the words come back',
    `${edit.doc.slides[0].layers.find((l) => l.id === added.id)?.text} ${await layer('Rewritten in the panel').count()}`,
    'Rewritten in the panel 1',
  )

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
  // Each turn that writes a slide, and each slide designer's turn, takes 5 s, so the loading screen can be seen
  // mid-build: once slide 1's designer wrote it, while slides 2 and 3's, started 5 s later, are still writing.
  await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/slide-delay?ms=5000`, { method: 'POST' })
  await page.getByRole('button', { name: 'Try again' }).click()
  const chip = page.locator('header [role=status]')
  await chip.filter({ hasText: 'Designing slide 1' }).waitFor({ timeout: 60_000 })
  const panel = page.getByRole('complementary', { name: 'Glendy' })
  const slots = page.getByRole('region', { name: 'Slides' })
  expectEqual(
    "while it works, Glendy's panel shows the conversation live with every slide at a designer, slide 1 fills in ringed, and its layers show",
    [
      (await panel.getByRole('list', { name: 'What Glendy did' }).locator('[aria-current=step]').allInnerTexts()).map((t) => t.split(' · ')[0].trim()).join('+'),
      await panel.getByText('Handed 3 slides to designers').count(),
      await panel.getByText('designed', { exact: true }).count(),
      await slots.getByRole('img', { name: 'Slide 1' }).locator('[data-layer-box]').count(),
      await slots.locator('li[aria-current=step] > p:text-is("Slide 1")').count(),
      await slots.getByRole('img', { name: /^Slide [23]$/ }).count(),
      (await page.getByRole('complementary', { name: 'Layers' }).getByRole('listitem').allInnerTexts()).join('+'),
      await page.getByRole('button', { name: 'Export' }).isDisabled(),
    ].join(' | '),
    'Slide 1+Slide 2+Slide 3 | 1 | 1 | 3 | 1 | 0 | Background+Headline+Person · a spot for your photo | true',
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
