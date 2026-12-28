// The carousel editor journey for verify:flow (docs/design/carousel-editor.md, "The editor"), run on the slides the
// creator's agent just drew. Every edit is checked twice: on the page, and as a carousel_revision row and the
// document in D1.
import type { Page } from 'playwright-core'
import type { CarouselDoc } from '../src/lib/carousel-doc.ts'
import { type Doc, type SignedInAgent, d1Rows, expectEqual, hydrated, ok, r2Keys, r2Object, shot, shots, pickOption, until } from './verify-harness.ts'

const STICKER = '<svg viewBox="0 0 100 100" width="100%" height="100%"><polygon points="50,4 62,38 98,38 69,60 80,96 50,74 20,96 31,60 2,38 38,38" fill="#facc15"></polygon></svg>'
const BADGE =
  '<svg viewBox="0 0 120 120" width="100%" height="100%"><defs><linearGradient id="badge"><stop offset="0" stop-color="#0f172a"></stop><stop offset="1" stop-color="#3157d0"></stop></linearGradient></defs><circle cx="60" cy="60" r="60" fill="url(#badge)"></circle><text x="60" y="78" text-anchor="middle" font-family="Inter" font-size="52" font-weight="800" fill="#fff">2</text></svg>'
/** An html layer, placed in px on a 1080 x 1350 frame. */
const html = (name: string, left: number, top: number, width: number, height: number, markup: string) => ({ type: 'html', name, x: left / 1080, y: top / 1350, w: width / 1080, h: height / 1350, rotation: 0, opacity: 1, html: markup })
const background = (fill = '#0f172a') => html('Background', 0, 0, 1080, 1350, `<div style="width:100%;height:100%;background:${fill}"></div>`)
const headline = (words: string, top: number) => html('Headline', 72, top, 936, 300, `<p style="margin:0;font-family:'Anton';font-size:84px;line-height:1.05;color:#fff">${words}</p>`)

/** What the creator's own agent does on a blank board: draws three slides and puts them in the Final Carousel in place of its empty slide. */
export async function drawSlides(call: SignedInAgent, carouselId: string) {
  const [empty] = (await call('get_carousel', { carouselId })).slots as string[]
  const { frameIds } = await call('create_frame', {
    carouselId,
    batchId: crypto.randomUUID(),
    frames: [
      { layers: [background(), headline('This was my week in the Bay.', 930), html('Sticker', 540, 80, 480, 560, STICKER)] },
      { layers: [background('#548cff'), headline('I met three founders building tools for creators.', 120), html('Badge', 72, 1130, 120, 120, BADGE)] },
      { layers: [background(), headline('Ship small and ship often.', 700), html('Sticker', 300, 120, 480, 520, STICKER)] },
    ],
  })
  await call('update_carousel', {
    carouselId,
    batchId: crypto.randomUUID(),
    ops: [...(frameIds as string[]).map((slideId, toIndex) => ({ op: 'slide.link', slideId, toIndex, swap: false })), { op: 'slide.remove', slideId: empty }],
  })
}

export async function verifyEditor({ page }: { page: Page }) {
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

  const designed = JSON.parse(String(row().doc)) as CarouselDoc
  expectEqual(
    "the Final Carousel is the agent's three slides, each drawn in html layers",
    designed.slides.map((s) => s.layers.map((l) => (l.type === 'html' ? l.name : l.type)).join('+')).join(' | '),
    'Background+Headline+Sticker | Background+Headline+Badge | Background+Headline+Sticker',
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
  await shots(page, 'editor')
  const rail = page.getByRole('navigation', { name: 'Editor tools' })
  expectEqual('the rail holds the tools of the board and no chat', (await rail.getByRole('button').allInnerTexts()).map((name) => name.trim()).join(), 'Text,Elements,Uploads,Carousels')
  await rail.getByRole('button', { name: 'Text' }).click()
  await page.getByRole('button', { name: 'Add a heading' }).waitFor()
  expectEqual('the app nav stays while the rail opens Text', await page.getByRole('navigation', { name: 'App' }).isVisible(), true)

  expectEqual('with no photo from the video selected there is no frame timeline', await page.getByRole('slider', { name: /^Frame for/ }).count(), 0)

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
}

/** Drafts that Glendy's built-in agent, now removed, left pending or failed: rows with no document. Each opens as a board to edit. */
export async function verifyUnfinishedDrafts({ page, base, conversionId, carouselId }: { page: Page; base: string; conversionId: string; carouselId: string }) {
  const [slide] = (JSON.parse(String(d1Rows(`select doc from carousel where id = '${carouselId}'`)[0].doc)) as CarouselDoc).slides
  const progress = JSON.stringify({ aspect: '4:5', plan: { title: 'Half a draft', look: {}, slides: [] }, slides: [slide, null], slideStatus: ['done', 'designing'] })
  for (const [status, written, layers] of [['generating', progress, slide.layers.length], ['failed', null, 0]] as const) {
    const id = crypto.randomUUID()
    // Older than the carousel under test, which stays the video's newest.
    d1Rows(
      `insert into carousel (id, conversion_id, brand_id, created_by_user_id, status, attempt, error_code, title, revision, doc, progress, created_at, updated_at) select '${id}', conversion_id, brand_id, created_by_user_id, '${status}', 1, ${status === 'failed' ? "'script_failed'" : 'null'}, 'Old draft', 0, null, ${written ? `'${written.replaceAll("'", "''")}'` : 'null'}, created_at - 1, updated_at from carousel where id = '${carouselId}'`,
    )
    await page.goto(`${base}/carousels/${conversionId}/${id}`)
    await page.locator('[data-canvas]').waitFor()
    await hydrated(page, 'header button')
    const opened = d1Rows(`select status, revision, error_code as error, json_array_length(doc, '$.slides') as slides, json_array_length(doc, '$.slides[0].layers') as layers from carousel where id = '${id}'`)[0]
    expectEqual(`a ${status} draft opens in the editor as revision 1 with the slides it had`, JSON.stringify(opened), JSON.stringify({ status: 'draft', revision: 1, error: null, slides: 1, layers }))
    await shots(page, `editor-old-draft-${status}`)
    await page.getByRole('navigation', { name: 'Editor tools' }).getByRole('button', { name: 'Text' }).click()
    await page.getByRole('button', { name: 'Add a heading' }).click()
    await until('the edit to be saved', () => (d1Rows(`select revision from carousel where id = '${id}'`)[0].revision === 2 ? true : null))
    ok('and takes an edit')
  }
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
