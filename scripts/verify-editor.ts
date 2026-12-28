// The carousel editor journey for verify:flow (docs/design/carousel-editor.md, "The editor"), run on the draft the
// flow's conversion just wrote. Every edit is checked twice: on the page, and as a carousel_revision row and the
// document in D1.
import { mkdirSync } from 'node:fs'
import type { Locator, Page } from 'playwright-core'
import type { CarouselDoc } from '../src/lib/carousel-doc.ts'
import { jpegSize } from '../src/lib/jpeg.ts'
import { FAKE_AI_PORT, type FakeAiRequest } from './fake-ai.ts'
import { type Doc, d1Rows, expectEqual, hydrated, ok, r2Keys, r2Object, shot, shots, pickOption, until } from './verify-harness.ts'

/** Glendy's replies in its panel, in order: each note as its text, each step as its tone and text, a fix's note after a colon. */
const transcript = async (panel: Locator) =>
  (await panel.getByRole('list', { name: 'Your conversation with Glendy' }).locator(':scope > li > p, :scope > li [data-step]').evaluateAll((els) =>
    els.map((el) => `${el.getAttribute('data-step') ?? 'text'} ${(el as HTMLElement).innerText.replace(/\n/g, ': ')}`),
  ))

export async function verifyEditor({ page, conversionId }: { page: Page; conversionId: string }) {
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
  const layer = (text: string) => canvas.getByRole('button', { name: `Text · ${text}` })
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
    'the draft is three slides, each drawn in html layers',
    designed.slides.map((s) => s.layers.map((l) => (l.type === 'html' ? l.name : l.type)).join('+')).join(' | '),
    'Background+Headline+Sticker | Background+Headline+Badge | Background+Headline+Sticker',
  )
  const brandId = String(d1Rows(`select brand_id as brandId from carousel where id = '${carouselId}'`)[0].brandId)
  const messages = d1Rows(
    `select m.seq, m.role, m.content, c.title from carousel_message m join carousel_conversation c on c.id = m.conversation_id where c.carousel_id = '${carouselId}' order by m.seq`,
  )
  expectEqual(
    'the run is saved as the carousel\'s first conversation, "Convert to carousel": the request, then nine turns of answers and tool results',
    `${messages[0]?.title} ${messages.map((m) => `${m.seq}${String(m.role)[0]}`).join(' ')}`,
    `Convert to carousel ${Array.from({ length: 19 }, (_, i) => `${i}${i % 2 ? 'a' : 'u'}`).join(' ')}`,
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
  const renders = r2Keys(`brands/${brandId}/carousels/${carouselId}/drafts/1/`).map((key) => ({ key, size: ((s) => `${s?.width}x${s?.height}`)(jpegSize(r2Object(key))) }))
  const render = renders.find((r) => r.size === '1080x1350')
  const sheet = renders.find((r) => r.size !== '1080x1350')
  expectEqual(
    'render_slide drew slide 1 and render_carousel all three slides in a row of 300 px tiles, each from the progress in the local Chrome, kept as a JPEG in R2 under the carousel, and named by the conversation',
    `${renders.length} ${render?.size} ${sheet?.size} ${String(messages[10]?.content).includes(String(render?.key))} ${String(messages[16]?.content).includes(String(sheet?.key))}`,
    '2 1080x1350 996x459 true true',
  )
  const turns = ((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as FakeAiRequest[]).flatMap((r) => (r.provider === 'anthropic' ? [r] : [])).slice(-9)
  expectEqual(
    "turn 3 on sees the style's reference, turn 6 on the render and turn 9 the whole carousel as images, and every turn after the first reads the cached prefix",
    turns.map((t) => `${t.turn}:${t.resultImages}:${t.cacheRead > 0}`).join(' '),
    '1:0:false 2:0:true 3:1:true 4:1:true 5:1:true 6:2:true 7:2:true 8:2:true 9:3:true',
  )

  await canvas.waitFor()
  // The canvas draws only the slides on screen; zoomed out, all three are.
  const zoomGroup = page.getByRole('group', { name: 'Zoom' })
  for (let i = 0; i < 3; i++) await zoomGroup.getByRole('button', { name: 'Zoom out' }).click()
  expectEqual(
    'the editor opens on the draft: its title, and every slide drawn from its layers with no photo',
    `${await page.getByLabel('Carousel title').inputValue()} ${await page.locator('[data-workspace] [data-slide]').count()} ${await page.locator('[data-workspace] img[data-slide-photo]').count()}`,
    `${start.title} ${start.slides.length} 0`,
  )
  await zoomGroup.getByRole('button', { name: 'Fit' }).click()
  const glendy = page.getByRole('complementary', { name: 'Glendy' })
  expectEqual(
    "Glendy's panel shows the creator's message and the draft's note, beside the app nav",
    [
      await glendy.getByText('Turn this video into an Instagram carousel in my style, Verify voice.').count(),
      await glendy.getByText(`Your draft is ready with ${designed.slides.length} slides.`).count(),
      await page.getByRole('navigation', { name: 'App' }).isVisible(),
    ].join(' '),
    '1 1 true',
  )
  expectEqual(
    "and the conversation that wrote the draft as a chat, in order: Glendy's notes and every step done, the style it read, the fix with its note, its summary, then the draft's note",
    (await transcript(glendy)).join(' | '),
    [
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
      'text Three slides: a hook, the point, and a closer. Big Anton type on dark.',
      `text Your draft is ready with ${designed.slides.length} slides.`,
    ].join(' | '),
  )
  await shots(page, 'editor')
  const rail = page.getByRole('navigation', { name: 'Editor tools' })
  expectEqual('no button swaps the app nav away', await page.getByRole('button', { name: /^Back to (the app menu|board|Glendy)$/ }).count(), 0)
  const appNav = page.getByRole('navigation', { name: 'App' })
  await rail.getByRole('button', { name: 'Text' }).click()
  await page.getByRole('button', { name: 'Add a heading' }).waitFor()
  const navWithText = await appNav.isVisible()
  await rail.getByRole('button', { name: 'Glendy', exact: false }).click()
  await glendy.waitFor()
  expectEqual("the app nav stays while the rail opens Text, then Glendy's panel", `${navWithText} ${await appNav.isVisible()}`, 'true true')

  expectEqual('with no photo from the video selected there is no frame timeline', await page.getByRole('slider', { name: /^Frame for/ }).count(), 0)

  await page.getByRole('navigation', { name: 'Editor tools' }).getByRole('button', { name: 'Text' }).click()
  await page.getByRole('button', { name: 'Add a heading' }).click()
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
  // Stays inside the layer's own box: a drop outside the slide's frame moves the layer onto the board instead.
  for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width / 2 - i * 2, box.y + box.height / 2 - (i * box.height) / 20)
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
  // Moving a slide re-pins the frames that would shift on the board (frame.place); the checks read the slide ops.
  const slideOps = (ops: string) => ops.split(',').filter((op) => op !== 'frame.place').join(',')
  await page.getByRole('region', { name: 'Final Carousel' }).getByRole('button', { name: '+ Add slide' }).click()
  await page.getByRole('dialog', { name: 'Add slide' }).getByRole('button', { name: 'Hook' }).click()
  edit = await landed(++revision)
  const fresh = edit.doc.slides.at(-1)!
  expectEqual(
    '+ Add slide picks a layout and puts that slide at the end of the Final Carousel',
    `${slideOps(edit.ops)} ${edit.doc.slides.length} ${fresh.layers.map((l) => l.text).join(' / ')}`,
    `slide.add ${start.slides.length + 1} Your hook\ngoes here / Swipe to see why →`,
  )
  await zoom.getByRole('button', { name: 'Fit' }).click()
  const inspector = page.getByRole('region', { name: 'Inspector' })
  // The ⋯ in the slide panel opens the frame's menu.
  const panelMenu = async (item: string) => {
    await inspector.getByRole('button', { name: 'Frame options' }).click()
    await page.getByRole('menu').getByRole('menuitem', { name: item }).click()
  }
  await panelMenu('Duplicate frame')
  edit = await landed(++revision)
  const copy = edit.doc.slides.at(-1)!
  expectEqual('Duplicate frame puts a copy with new ids after it', `${slideOps(edit.ops)} ${edit.doc.slides.length} ${copy.id !== fresh.id} ${copy.layers[0]?.text}`, `slide.add ${start.slides.length + 2} true ${fresh.layers[0].text}`)
  // The id for an AI agent, and the frame's right-click menu. Neither copy writes a revision, or the next one would be off.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
  await shot(page, 'frame-id-panel')
  await panelMenu('Copy frame ID')
  await page.getByRole('status').filter({ hasText: 'Frame ID copied' }).waitFor()
  expectEqual("the panel's Copy frame ID copies the selected frame's id", await clipboard(), copy.id)
  const frameMenu = async (id: string, item: string) => {
    await page.locator(`[data-board-frame="${id}"]`).click({ button: 'right' })
    await shot(page, 'frame-menu')
    await page.getByRole('menu').getByRole('menuitem', { name: item }).click()
  }
  for (let i = 0; i < 5; i++) await zoom.getByRole('button', { name: 'Zoom out' }).click()
  await frameMenu(fresh.id, 'Copy frame ID')
  await until("the other frame's id on the clipboard", async () => ((await clipboard()) === fresh.id ? true : null))
  await panelMenu('Copy frame ID')
  await until("the selected frame's id on the clipboard", async () => ((await clipboard()) === copy.id ? true : null))
  ok("right-click, Copy frame ID copies another frame's id and leaves the selection alone")
  await frameMenu(fresh.id, 'Duplicate frame')
  edit = await landed(++revision)
  const second = edit.doc.slides[edit.doc.slides.findIndex((s) => s.id === fresh.id) + 1]
  expectEqual('right-click, Duplicate frame puts a copy right after that frame', `${slideOps(edit.ops)} ${edit.doc.slides.length} ${second.id !== copy.id} ${second.layers[0]?.text}`, `slide.add ${start.slides.length + 3} true ${fresh.layers[0].text}`)
  await frameMenu(second.id, 'Delete frame')
  edit = await landed(++revision)
  expectEqual('right-click, Delete frame takes it out', `${slideOps(edit.ops)} ${edit.doc.slides.slice(-2).map((s) => s.id).join()}`, `slide.unlink,slide.remove ${[fresh.id, copy.id].join()}`)
  await page.locator(`[data-board-frame="${copy.id}"]`).click()
  await zoom.getByRole('button', { name: 'Fit' }).click()
  await page.keyboard.press('Alt+ArrowLeft')
  edit = await landed(++revision)
  expectEqual('⌥← moves the slide left', `${slideOps(edit.ops)} ${edit.doc.slides.slice(-2).map((s) => s.id).join()}`, `slide.move ${[copy.id, fresh.id].join()}`)
  if (process.env.VERIFY_SHOTS) await inspector.screenshot({ path: `${process.env.VERIFY_SHOTS}/editor-inspector.png` })
  await panelMenu('Delete frame')
  edit = await landed(++revision)
  expectEqual('Delete frame takes it out of the carousel and off the board', `${slideOps(edit.ops)} ${edit.doc.slides.map((s) => s.id).join()}`, `slide.unlink,slide.remove ${[...start.slides.map((s) => s.id), fresh.id].join()}`)

  await pickOption(page, 'Slide shape', '1:1')
  edit = await landed(++revision)
  expectEqual('the slide shape control sets the aspect', `${edit.ops} ${edit.doc.aspect}`, 'doc.setAspect 1:1')

  // Delete leaves no slide current, and a layer takes clicks only on the current slide: pick slide 1's frame first.
  await page.locator('[data-workspace]').getByRole('button', { name: 'Slide 1', exact: true }).click()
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
      (await page.getByRole('combobox', { name: /^Slide shape/ }).textContent())?.split(' ')[0],
      await layer('Rewritten in the panel').evaluate((el) => getComputedStyle(el.querySelector('div')!).color),
    ].join(' '),
    '1:1 rgb(250, 204, 21)',
  )

  await page.getByRole('button', { name: 'Undo' }).click()
  edit = await landed(++revision)
  // D1 can hold the revision before the page draws it.
  await layer('Ship it').waitFor()
  const undone = d1Rows(`select undoes from carousel_revision where carousel_id = '${carouselId}' and revision = ${revision}`)[0].undoes
  expectEqual(
    'Undo asks the server: a new revision that undoes the text edit, and the page shows the old words',
    `${undone} ${edit.doc.slides[0].layers.find((l) => l.id === added.id)?.text} ${await layer('Ship it').count()}`,
    `${revision - 1} Ship it 1`,
  )
  await page.getByRole('button', { name: 'Redo' }).click()
  edit = await landed(++revision)
  await layer('Rewritten in the panel').waitFor()
  expectEqual(
    'Redo undoes the undo: the words come back',
    `${edit.doc.slides[0].layers.find((l) => l.id === added.id)?.text} ${await layer('Rewritten in the panel').count()}`,
    'Rewritten in the panel 1',
  )

  const stack = inspector.getByRole('list', { name: 'Layers, front to back' })
  const stackOrder = async () => (await stack.getByRole('listitem').allInnerTexts()).join(' | ')
  expectEqual(
    "the Inspector lists slide 1's layers front to back, the text added last on top, with the slide itself as the last row",
    await stackOrder(),
    'Rewritten in the panel | Sticker | Headline | Background | Slide 1',
  )
  const grip = inspector.getByRole('button', { name: 'Reorder Rewritten in the panel' })
  const gripBox = (await grip.boundingBox())!
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2 + 48, { steps: 8 })
  await page.mouse.up()
  edit = await landed(++revision)
  expectEqual(
    "dragging a layer's grip one row down is one layer.move, and the stack shows the new order",
    `${edit.ops} ${edit.doc.slides[0].layers.map((l) => l.id === added.id).indexOf(true)} ${await stackOrder()}`,
    'layer.move 2 Sticker | Rewritten in the panel | Headline | Background | Slide 1',
  )
  await grip.focus()
  await page.keyboard.press('ArrowUp')
  edit = await landed(++revision)
  expectEqual('ArrowUp on the grip brings the layer forward again as one layer.move', `${edit.ops} ${await stackOrder()}`, 'layer.move Rewritten in the panel | Sticker | Headline | Background | Slide 1')

  await inspector.getByRole('button', { name: 'Rewritten in the panel', exact: true }).click()
  expectEqual(
    "selecting a text layer in the stack shows its Text, Color and Arrange sections",
    (await inspector.locator('summary').allInnerTexts()).join(' | '),
    'Text | Color | Arrange',
  )
  await inspector.getByRole('radio', { name: 'Pill', exact: true }).click()
  edit = await landed(++revision)
  const pilled = edit.doc.slides[0].layers.find((l) => l.id === added.id)!
  expectEqual('picking the Pill preset is one layer.update: a black pill and no outline', `${edit.ops} ${pilled.background} ${pilled.outline}`, 'layer.update #000000 null')
  await inspector.getByRole('radio', { name: 'Outline', exact: true }).click()
  edit = await landed(revision + 1)
  const outlined = edit.doc.slides[0].layers.find((l) => l.id === added.id)!
  expectEqual('and the Outline preset puts the black outline back with no pill', `${edit.ops} ${outlined.background} ${outlined.outline}`, 'layer.update null #000000')

  const size = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  const tools = page.getByRole('toolbar', { name: 'Tools' })
  await tools.waitFor()
  expectEqual('at 390px the bottom tool bar has no Frame tool with no photo from the video selected', await tools.getByRole('button', { name: 'Frame' }).count(), 0)
  await tools.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('region', { name: 'Edit' }).getByRole('region', { name: 'Inspector' }).waitFor()
  ok('and its Edit tool opens the Edit sheet with the inspector')
  await shots(page, 'editor-phone-edit')
  await tools.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('region', { name: 'Edit' }).waitFor({ state: 'detached' })
  // The text added above covers the sticker's middle, so tap its lower left corner.
  const sticker = page.locator('[data-canvas]').getByRole('button', { name: 'Sticker' })
  await sticker.click({ position: { x: 8, y: (await sticker.boundingBox())!.height - 8 } })
  const layersSheet = page.getByRole('region', { name: 'Layers' })
  const stickerRow = layersSheet.getByRole('button', { name: 'Sticker', exact: true })
  await stickerRow.waitFor()
  const [rowBox, sheetBox] = [(await stickerRow.boundingBox())!, (await layersSheet.boundingBox())!]
  expectEqual(
    "at 390px a tap on a canvas layer with no sheet open opens the Layers sheet, with that layer's row current and visible in it",
    `${await stickerRow.getAttribute('aria-current')} ${rowBox.y >= sheetBox.y && rowBox.y + rowBox.height <= sheetBox.y + sheetBox.height}`,
    'true true',
  )
  await shots(page, 'editor-phone-layers')
  await stickerRow.click()
  const editor = page.getByRole('region', { name: 'Edit' }).getByRole('region', { name: 'Inspector' })
  expectEqual("picking the row opens the Edit sheet on that layer's properties", await editor.getByRole('heading', { name: 'Sticker', exact: true }).count(), 1)
  await editor.getByRole('button', { name: 'Layers', exact: true }).click()
  await page.getByRole('region', { name: 'Layers' }).waitFor()
  ok("the Edit sheet's Layers button goes back to the Layers sheet")
  await tools.getByRole('button', { name: 'Layers' }).click()
  await page.getByRole('region', { name: 'Layers' }).waitFor({ state: 'detached' })
  ok('and the Layers tool closes the sheet')
  await tools.getByRole('button', { name: 'Uploads' }).click()
  const uploadsSheet = page.getByRole('region', { name: 'Uploads' })
  await uploadsSheet.getByRole('button', { name: 'Upload files' }).waitFor()
  expectEqual('at 390px the Uploads tool opens the Uploads sheet with Upload files and Pick a moment, with no horizontal overflow', `${await uploadsSheet.getByRole('button', { name: /^Pick a moment/ }).count()} ${await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)}`, '1 true')
  await uploadsSheet.getByRole('button', { name: 'Close' }).click()
  await uploadsSheet.waitFor({ state: 'detached' })
  ok('and × closes the Uploads sheet on a phone')
  if (size) await page.setViewportSize(size)
  return { carouselId }
}

/**
 * Glendy's own draft, which only the built-in agent writes (GLENDY_AGENT_ENABLED; off for launch): a failed draft and
 * Try again built live, a draft that asks first, and the chat sheet on a phone. verify:flow runs it under --features takes.
 */
export async function verifyDraftAgent({ page, base, conversionId, carouselId }: { page: Page; base: string; conversionId: string; carouselId: string }) {
  const canvas = page.locator('[data-canvas]')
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
    `${await page.getByRole('button', { name: 'Try again' }).count()} ${await page.getByText('Even beans have off days.').count()} ${await page.getByRole('button', { name: 'Share' }).count()}`,
    '1 1 0',
  )
  await shots(page, 'editor-failed')
  // Each turn's write_slide inputs stream over 6 s, so the loading screen shows the slides built layer by layer: slide 1,
  // then a fix of slide 1 and slide 2 in one turn, then slide 3.
  await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/slide-delay?ms=6000`, { method: 'POST' })
  // A click before hydration is lost.
  await hydrated(page, 'button')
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
      return lines.at(-1) === 'active Writing slide 2…' ? lines : null
    },
    5_000,
  )
  expectEqual(
    "and Glendy's panel is a live chat of that work: its notes in order, the steps before done, slide 1's fix written and waiting its turn, and slide 2 under way",
    midBuild.join(' | '),
    [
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
    "once that turn is saved, Glendy's panel shows slide 1's fix done, slides 1 and 2 hold their 3 layers with no old version, slide 3 is ringed as Glendy builds it, and Share waits",
    [
      await panel.locator('[data-step=done]', { hasText: 'Fixed slide 1' }).count(),
      await slot(1).locator('[data-layer-box]').count(),
      await slot(1).locator('[data-old-version]').count(),
      await slot(2).locator('[data-layer-box]').count(),
      await slots.locator('li[aria-current=step] > p:text-is("Slide 3")').count(),
      await page.getByRole('button', { name: 'Share' }).isDisabled(),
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

  // A draft that asks first: Glendy's questions dock under its panel, and the draft goes on once they are answered.
  const askingId = crypto.randomUUID()
  d1Rows(
    `insert into carousel (id, conversion_id, brand_id, created_by_user_id, status, attempt, error_code, title, revision, doc, created_at, updated_at) select '${askingId}', conversion_id, brand_id, created_by_user_id, 'failed', 1, 'script_failed', '', 0, null, created_at - 1, updated_at from carousel where id = '${carouselId}'`,
  )
  await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/draft-questions`, { method: 'POST' })
  await page.goto(`${base}/carousels/${conversionId}/${askingId}`)
  // A click before hydration is lost.
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Try again' }).click()
  const questions = page.getByRole('complementary', { name: 'Glendy' }).getByRole('region', { name: "glendy's questions" })
  await questions.getByText('What should the carousel do?').waitFor({ timeout: 30_000 })
  const asked = () => d1Rows(`select status, answers from carousel_question where carousel_id = '${askingId}'`)
  expectEqual('a draft that asks waits with its questions docked in the panel', `${JSON.stringify(asked())} ${await page.getByRole('button', { name: 'Reply in chat' }).count()}`, '[{"status":"waiting","answers":null}] 0')
  await shots(page, 'draft-questions')
  await questions.getByText('Tell the story').click()
  await questions.getByText('What should the carousel do?').waitFor({ state: 'detached' })
  await questions.getByText('Save this').click()
  await questions.getByText('Link in bio').click()
  await shots(page, 'draft-questions-multi')
  await questions.getByRole('button', { name: 'Send' }).click()
  await canvas.waitFor({ timeout: 90_000 })
  expectEqual(
    'once answered, the draft writes on and the editor opens, with the answers in the chat',
    `${JSON.stringify(asked())} ${await page.getByRole('complementary', { name: 'Glendy' }).getByRole('definition').allInnerTexts()}`,
    '[{"status":"answered","answers":"[{\\"picked\\":[1],\\"text\\":\\"\\"},{\\"picked\\":[1,2],\\"text\\":\\"\\"}]"}] Tell the story,Save this, Link in bio',
  )
  await shots(page, 'draft-questions-answered')

  const size = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  const tools = page.getByRole('toolbar', { name: 'Tools' })
  await tools.getByRole('button', { name: 'Glendy' }).click()
  const chatSheet = page.getByRole('region', { name: 'Glendy' })
  await chatSheet.getByRole('textbox', { name: 'Message Glendy' }).waitFor()
  expectEqual('at 390px the Glendy tool opens the chat sheet with a single Message Glendy composer and Send button', `${await page.getByRole('textbox', { name: 'Message Glendy' }).count()} ${await chatSheet.getByRole('button', { name: 'Send' }).count()}`, '1 1')
  await chatSheet.getByRole('button', { name: 'Close' }).click()
  await chatSheet.waitFor({ state: 'detached' })
  if (size) await page.setViewportSize(size)
}

/** The conversion's slide photos and its carousels' R2 prefixes, taken before Delete removes the rows that name them. */
export function heldInR2(conversionId: string) {
  const photoKeys = d1Rows(`select r2_key as key from carousel_photo where conversion_id = '${conversionId}' and origin in ('frame', 'library')`).map((p) => String(p.key))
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
  expectEqual('Delete also removes the slide photos from R2, frames and copies of uploads', photoKeys.every(gone), true)
  expectEqual('Delete also removes every carousel export, zip and doc from R2', JSON.stringify(prefixes.flatMap(r2Keys)), '[]')
}
