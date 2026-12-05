// The carousel editor journey for verify:flow (docs/design/carousel-editor.md, "The editor"), run on the draft the
// flow's Convert just wrote. Every edit is checked twice: on the page, and as a carousel_revision row and the
// document in D1.
import { mkdirSync } from 'node:fs'
import type { Locator, Page } from 'playwright-core'
import { slidePhoto, type CarouselDoc } from '../src/lib/carousel-doc.ts'
import { jpegSize } from '../src/lib/jpeg.ts'
import { FAKE_AI_PORT, type FakeAiRequest } from './fake-ai.ts'
import { type Doc, CAROUSEL_DOC, clock, d1Rows, expectEqual, ok, r2Keys, r2Object, shot, shots, until } from './verify-harness.ts'

/** Glendy's replies in its panel, in order: each note as its text, each step as its tone and text, a fix's note after a colon. */
const transcript = async (panel: Locator) =>
  (await panel.getByRole('list', { name: 'Your conversation with Glendy' }).locator(':scope > li > p, :scope > li [data-step]').evaluateAll((els) =>
    els.map((el) => `${el.getAttribute('data-step') ?? 'text'} ${(el as HTMLElement).innerText.replace(/\n/g, ': ')}`),
  ))

/** The lines of the board's newest turn, from its processing step on. */
const lastTurn = (lines: string[]) => lines.slice(lines.map((l) => l.startsWith('done Processed')).lastIndexOf(true))

export async function verifyEditor({ page, base, boardId }: { page: Page; base: string; boardId: string }) {
  const carouselId = new URL(page.url()).pathname.split('/').at(-1)!
  const row = () => d1Rows(`select revision, ${CAROUSEL_DOC} as doc from carousel where id = '${carouselId}'`)[0]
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
  const layer = (text: string) => canvas.getByRole('button', { name: `Text · ${text}` })
  let revision = Number(row().revision)
  const start = doc()

  const [draftRow] = d1Rows(`select status, revision, attempt, model, progress, json_array_length(${CAROUSEL_DOC}, '$.slides') as slides from carousel where board_id = '${boardId}'`)
  expectEqual(
    'D1 holds one carousel, a draft at revision 1 by Haiku, its progress cleared',
    JSON.stringify(draftRow),
    JSON.stringify({ status: 'draft', revision: 1, attempt: 1, model: 'claude-haiku-5-5', progress: null, slides: draftRow?.slides }),
  )
  const designed = JSON.parse(String(row().doc)) as CarouselDoc
  expectEqual(
    'the draft is three slides with no photo (no image layer), each drawn in html layers, slides 1 and 3 with a person placeholder',
    designed.slides.map((s) => s.layers.map((l) => (l.type === 'html' ? `${l.name}${l.role ? `(${l.role})` : ''}` : l.type)).join('+')).join(' | '),
    'Background+Headline+Person(person) | Background+Headline+Badge | Background+Headline+Person(person)',
  )
  const brandId = String(d1Rows(`select brand_id as brandId from carousel where id = '${carouselId}'`)[0].brandId)
  // The messages of the turn that drafted the carousel, in the board's chat; the server's processing step apart.
  const turnRows = d1Rows(
    `select m.seq, m.role, m.content from chat_message m join glendy_turn t on t.id = m.turn_id where t.carousel_id = '${carouselId}' order by m.seq`,
  )
  const isServer = (m: Record<string, unknown>) => String(m.content).includes('"server":true')
  const messages = turnRows.filter((m) => !isServer(m))
  expectEqual(
    "the run is saved as its turn's messages in the board's chat: the request, the processing step the server wrote, then nine turns of answers and tool results",
    `${turnRows.filter(isServer).map((m) => String(m.role)[0]).join('')} ${messages.map((m) => String(m.role)[0]).join('')}`,
    `au ${Array.from({ length: 19 }, (_, i) => (i % 2 ? 'a' : 'u')).join('')}`,
  )
  expectEqual(
    'Glendy found the style the request named: list_styles, then get_style for it, answered with its instructions and its reference image as an R2 key',
    [String(messages[1]?.content).includes('"list_styles"'), String(messages[3]?.content).includes('"get_style"'), /<style_instructions>[\s\S]*"key":"brands\/[^"]+\/styles\//.test(String(messages[4]?.content))].join(' '),
    'true true true',
  )
  expectEqual(
    'the sanitizer took the image, the class and the url() out of the first write of slide 1, and told the model',
    String(messages[8]?.content).includes('The sanitizer took out <img>, the class attribute, the src attribute, url(...) in a style.'),
    true,
  )
  const renders = r2Keys(`brands/${brandId}/boards/${boardId}/carousels/${carouselId}/drafts/1/`).map((key) => ({ key, size: ((s) => `${s?.width}x${s?.height}`)(jpegSize(r2Object(key))) }))
  const render = renders.find((r) => r.size === '1080x1350')
  const sheet = renders.find((r) => r.size !== '1080x1350')
  expectEqual(
    'render_slide drew slide 1 and render_carousel all three slides in a row of 300 px tiles, each from the progress in the local Chrome, kept as a JPEG in R2 under the carousel, and named by the turn\'s messages',
    `${renders.length} ${render?.size} ${sheet?.size} ${String(messages[10]?.content).includes(String(render?.key))} ${String(messages[16]?.content).includes(String(sheet?.key))}`,
    '2 1080x1350 996x459 true true',
  )
  const turns = ((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as FakeAiRequest[]).flatMap((r) => (r.provider === 'anthropic' ? [r] : [])).slice(-9)
  expectEqual(
    "each turn sends strict tools, turn 3 on sees the style's reference, turn 6 on the render and turn 9 the whole carousel as images, and every turn after the first reads the cached prefix",
    turns.map((t) => `${t.turn}:${t.strict}:${t.resultImages}:${t.cacheRead > 0}`).join(' '),
    '1:true:0:false 2:true:0:true 3:true:1:true 4:true:1:true 5:true:1:true 6:true:2:true 7:true:2:true 8:true:2:true 9:true:3:true',
  )

  await canvas.waitFor()
  expectEqual(
    'the editor opens on the draft: its title, and every slide drawn from its layers with no photo',
    `${await page.getByLabel('Carousel title').inputValue()} ${await page.locator('[data-workspace] [data-slide]').count()} ${await page.locator('[data-workspace] img[data-slide-photo]').count()}`,
    `${start.title} ${start.slides.length} 0`,
  )
  const glendy = page.getByRole('complementary', { name: 'Glendy' })
  expectEqual(
    "Glendy's panel takes the nav's place with the creator's message, the slides with a person placeholder, and no app nav",
    [
      await glendy.getByText('Turn this video into an Instagram carousel in my style, Verify voice.').count(),
      await glendy.getByText(`Your draft is ready: ${designed.slides.length} slides`).count(),
      await glendy.getByText('Slides 1 and 3 have a person placeholder for your photo.').count(),
      await page.getByRole('navigation', { name: 'App' }).isVisible(),
    ].join(' '),
    '1 1 1 false',
  )
  expectEqual(
    "and the board's chat, in order: the video processed, then Glendy's notes and every step done, the style it read, the fix with its note, ending with its summary",
    (await transcript(glendy)).join(' | ').replace(/^done Processed @[\w.]+'s video \| /, 'done Processed the video | '),
    [
      'done Processed the video',
      'text Looking for your style, Verify voice.',
      'done Looked at your styles',
      'done Read your style: Verify voice',
      'text Big Anton type on dark slides, one idea per slide.',
      'done Wrote the outline: 3 slides',
      'done Wrote slide 1',
      'text Checking the hook.',
      'done Checked slide 1',
      'text The headline ran long. Fixing it, then slide 2.',
      'done Fixed slide 1: headline overflowed',
      'done Wrote slide 2',
      'done Wrote slide 3',
      'text Checking the slides side by side.',
      'done Looked at the whole carousel',
      'text Three slides: a hook with you on it, the point, and a closer. Big Anton type on dark.',
    ].join(' | '),
  )
  await shots(page, 'editor')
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
  const [frame] = d1Rows(`select id, time_ms as timeMs from photo where board_id = '${boardId}' and origin = 'frame' and time_ms between ${target - 100} and ${target}`)
  expectEqual(
    'Use this moment cuts that frame into a photo row and adds it to the slide as one layer.add of a full-bleed image layer at the back',
    `${edit.ops} ${JSON.stringify(edit.doc.slides[0].layers[0], ['type', 'photoId', 'x', 'y', 'w', 'h'])}`,
    `layer.add ${JSON.stringify({ type: 'image', photoId: frame?.id, x: 0, y: 0, w: 1, h: 1.25 })}`,
  )
  await page.waitForFunction(() => !document.querySelector('[data-canvas] video[data-preview]'), null, { timeout: 15_000 })
  expectEqual(
    'the preview gives way to the new photo once it has loaded',
    await canvas.locator('img').evaluate((i: HTMLImageElement) => `${new URL(i.src).pathname.split('/').at(-1)} ${i.naturalWidth > 0} ${getComputedStyle(i).visibility}`),
    `${String(frame?.id)} true visible`,
  )
  await shots(page, 'editor-new-frame')
  const photos = d1Rows(`select id, r2_key as key from photo where board_id = '${boardId}' and origin = 'frame'`)
  expectEqual(
    'the slide photo is a JPEG frame in the local R2 bucket under the board',
    photos.map((p) => `${String(p.key).startsWith(`brands/`) && String(p.key).includes(`/boards/${boardId}/photos/`)} ${r2Object(String(p.key)).subarray(0, 2).toString('hex')}`).join(' '),
    'true ffd8',
  )
  const photoPath = `/api/boards/${boardId}/photos/${String(photos[0]?.id)}`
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
    `${edit.ops} ${edit.doc.slides.length} ${slidePhoto(fresh)?.photoId === slidePhoto(a)?.photoId && Boolean(slidePhoto(fresh))} ${fresh.layers.at(-1)?.text}`,
    `slide.add ${start.slides.length + 1} true Your words here`,
  )
  await zoom.getByRole('button', { name: 'Fit' }).click()
  const inspector = page.getByRole('region', { name: 'Inspector' })
  await inspector.getByRole('button', { name: 'Duplicate slide', exact: true }).click()
  edit = await landed(++revision)
  const copy = edit.doc.slides[2]
  expectEqual('Duplicate puts a copy with new ids after it', `${edit.ops} ${edit.doc.slides.length} ${copy.id !== fresh.id} ${copy.layers.at(-1)?.text}`, `slide.add ${start.slides.length + 2} true Your words here`)
  const slotRows = () => d1Rows(`select id, position from carousel_slot where carousel_id = '${carouselId}'`).map((r) => `${String(r.id)}@${Number(r.position)}`)
  const before = slotRows()
  await page.keyboard.press('Alt+ArrowLeft')
  edit = await landed(++revision)
  expectEqual('⌥← moves the slide left', `${edit.ops} ${edit.doc.slides.slice(0, 3).map((s) => s.id).join()}`, `slide.move ${[a.id, copy.id, fresh.id].join()}`)
  expectEqual('the move rewrites one carousel_slot row, its position between its new neighbors', slotRows().filter((s) => !before.includes(s)).length, 1)
  if (process.env.VERIFY_SHOTS) await inspector.screenshot({ path: `${process.env.VERIFY_SHOTS}/editor-inspector.png` })
  await inspector.getByRole('button', { name: 'Delete slide', exact: true }).click()
  edit = await landed(++revision)
  expectEqual('Delete removes it', `${edit.ops} ${edit.doc.slides.map((s) => s.id).join()}`, `slide.remove ${[a.id, fresh.id, ...start.slides.slice(1).map((s) => s.id)].join()}`)

  await page.getByRole('combobox', { name: 'Slide shape' }).selectOption('1:1')
  edit = await landed(++revision)
  expectEqual(
    'the slide shape control sets the aspect and refits both full-bleed photo layers to the new shape, in one batch',
    `${edit.ops} ${edit.doc.aspect} ${JSON.stringify(edit.doc.slides[0].layers[0], ['type', 'x', 'y', 'w', 'h'])}`,
    `doc.setAspect,layer.update,layer.update 1:1 ${JSON.stringify({ type: 'image', x: 0, y: 0, w: 1, h: 1 })}`,
  )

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

  // A second carousel whose draft failed, and the board's turn that drafted it: the state a CAROUSEL run leaves when the
  // model call fails. The UI has no way to send a second message yet, so it goes straight into D1, newer than the first.
  const versionId = crypto.randomUUID()
  const versionTurn = crypto.randomUUID()
  d1Rows(
    `insert into carousel (id, board_id, brand_id, created_by_user_id, status, attempt, error_code, title, revision, created_at, updated_at) select '${versionId}', board_id, brand_id, created_by_user_id, 'failed', 1, 'script_failed', '', 0, created_at + 1, updated_at from carousel where id = '${carouselId}'`,
  )
  d1Rows(
    `insert into chat_message (id, board_id, seq, role, content, turn_id) select '${versionTurn}-ask', '${boardId}', max(seq) + 1, 'user', '[{"role":"user","content":[{"type":"text","content":"Turn this video into an Instagram carousel."}]}]', '${versionTurn}' from chat_message where board_id = '${boardId}'`,
  )
  d1Rows(
    `insert into glendy_turn (id, board_id, trigger_message_id, carousel_id, status, error_code) values ('${versionTurn}', '${boardId}', '${versionTurn}-ask', '${versionId}', 'failed', 'script_failed')`,
  )
  await page.goto(`${base}/carousels/${boardId}/${versionId}`)
  await page.getByRole('alert').getByText("Glendy couldn't write a script for this video.", { exact: false }).waitFor()
  expectEqual(
    'a failed draft shows the editor shell with the error, Try again and the bean line, and no edit controls',
    `${await page.getByRole('button', { name: 'Try again' }).count()} ${await page.getByText('Even beans have off days.').count()} ${await page.getByRole('button', { name: 'Export' }).count()}`,
    '1 1 0',
  )
  await shots(page, 'editor-failed')
  // Each turn's write_slide inputs stream over 6 s, so the loading screen shows the slides built layer by layer: slide 1,
  // then a fix of slide 1 and slide 2 in one turn, then slide 3.
  await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/slide-delay?ms=6000`, { method: 'POST' })
  await page.getByRole('button', { name: 'Try again' }).click()
  // With VERIFY_SHOTS, a frame every 300 ms while the slides are built, for a recording of it.
  let filming = Boolean(process.env.VERIFY_SHOTS)
  const film = (async () => {
    if (filming) mkdirSync(`${process.env.VERIFY_SHOTS}/building`, { recursive: true })
    try {
      for (let n = 0; filming; n++) {
        await page.screenshot({ path: `${process.env.VERIFY_SHOTS}/building/${String(n).padStart(4, '0')}.png` })
        await page.waitForTimeout(300)
      }
    } catch {
      // The page closed: a check failed, and its error is the one to report.
    }
  })()
  const chip = page.locator('header [role=status]')
  const panel = page.getByRole('complementary', { name: 'Glendy' })
  const slots = page.getByRole('region', { name: 'Slides' })
  const slot = (n: number) => slots.getByRole('img', { name: `Slide ${n}` })
  const feed = page.getByRole('complementary', { name: 'Layers' }).getByRole('listitem')
  await chip.filter({ hasText: 'Designing slide 2' }).waitFor({ timeout: 60_000 })
  await slot(2).locator('[data-layer-box]').first().waitFor()
  const [drawn, cursorOn] = await slot(2).evaluate((el) => [el.querySelectorAll('[data-layer-box]').length, Number(el.querySelector('[data-cursor]')?.getAttribute('data-cursor-layer'))])
  const listed = (await feed.allInnerTexts()).join('+')
  expectEqual(
    "mid-build, slide 2 shows the layers written so far, fewer than its 3, with Glendy's cursor on the newest or drawing the next; the Layers panel lists what arrived; slide 1's fix shows over its old version",
    [drawn < 3, cursorOn === drawn - 1 || cursorOn === drawn, listed.length > 0 && 'Background+Headline+Badge'.startsWith(listed), await slot(1).locator('[data-old-version]').count()].join(' '),
    'true true true 1',
  )
  // The panel comes in the same read as the chip, from the reply Glendy is streaming.
  const midBuild = await until(
    "Glendy's newest step to be slide 2, under way",
    async () => {
      const lines = await transcript(panel)
      return lines.at(-1) === 'active Writing slide 2…' ? lastTurn(lines) : null
    },
    5_000,
  )
  expectEqual(
    "and Glendy's panel is a live chat of that work, after the board's first turn: the video processed again, its notes in order, the steps before done, slide 1's fix written and waiting its turn, and slide 2 under way",
    midBuild.join(' | ').replace(/^done Processed @[\w.]+'s video/, 'done Processed the video'),
    [
      'done Processed the video',
      'text Big Anton type on dark slides, one idea per slide.',
      'done Wrote the outline: 3 slides',
      'done Wrote slide 1',
      'text Checking the hook.',
      'done Checked slide 1',
      'text The headline ran long. Fixing it, then slide 2.',
      'queued Fixing slide 1: headline overflowed',
      'active Writing slide 2…',
    ].join(' | '),
  )
  await shot(page, 'editor-building')
  await slot(2).locator('[data-layer-box]').nth(2).waitFor()
  ok("then the cursor draws slide 2's last layer")
  await panel.locator('[aria-current=step]', { hasText: /^Thinking…$/ }).waitFor({ timeout: 15_000 })
  expectEqual(
    "once that turn's calls ran, Glendy thinks about the next one under its steps, now done",
    (await transcript(panel)).slice(-3).join(' | '),
    'done Fixed slide 1: headline overflowed | done Wrote slide 2 | active Thinking…',
  )
  await shot(page, 'editor-thinking')
  await chip.filter({ hasText: 'Designing slide 3' }).waitFor({ timeout: 30_000 })
  expectEqual(
    "once that turn is saved, Glendy's panel shows slide 1's fix done in this turn, slides 1 and 2 hold their 3 layers with no old version, slide 3 is ringed as Glendy builds it, and Export waits",
    [
      lastTurn(await transcript(panel)).filter((l) => l.startsWith('done Fixed slide 1')).length,
      await slot(1).locator('[data-layer-box]').count(),
      await slot(1).locator('[data-old-version]').count(),
      await slot(2).locator('[data-layer-box]').count(),
      await slots.locator('li[aria-current=step] > p:text-is("Slide 3")').count(),
      await page.getByRole('button', { name: 'Export' }).isDisabled(),
    ].join(' | '),
    '1 | 3 | 0 | 3 | 1 | true',
  )
  filming = false
  await film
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

/** The board's slide photos and its R2 prefix, taken before Delete removes the rows that name them. */
export function heldInR2(boardId: string) {
  const photoKeys = d1Rows(`select r2_key as key from photo where board_id = '${boardId}'`).map((p) => String(p.key))
  const prefixes = d1Rows(`select id, brand_id as brandId from board where id = '${boardId}'`).map((b) => `brands/${String(b.brandId)}/boards/${String(b.id)}/`)
  expectEqual(
    "before Delete the board holds its photos and its carousels' files in R2 (exports, zip, doc)",
    `${photoKeys.length > 0} ${prefixes.flatMap(r2Keys).some((k) => k.includes('/carousels/'))}`,
    'true true',
  )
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
  expectEqual("Delete also removes every file under the board's prefix from R2: carousel exports, zips and docs", JSON.stringify(prefixes.flatMap(r2Keys)), '[]')
}
