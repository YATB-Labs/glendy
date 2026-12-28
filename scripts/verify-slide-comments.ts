// Drives comments in the carousel editor against a fresh local Worker (port 3195, VERIFY_PORT to change; the
// fake AI server listens on the port + 4). At 1440px: add, refuse beside the slides, reload, reply, edit, delete and undo,
// resolve and reopen, a slide deleted and brought back, the panel and the inspector in one place, a failed save, an
// agent's reply arriving live, the prompt dialog, a comment on the board as a whole, and files on comments: picked,
// pasted, dropped, failed and sent by the agent, and all of them in Uploads, a video with its transcript and storyboard
// from the real ffmpeg container (Docker must run). Then 1100px, Arabic, and a phone at 390px. VERIFY_SHOTS=<dir> saves
// screenshots.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright-core'

const PORT = process.env.VERIFY_PORT ?? '3195'
process.env.FAKE_PORT_BASE ??= PORT
const { checksPassed, codeSentTo, d1Rows, expectEqual, failureShot, hydrated, ok, pickLanguage, section, submitWhenTurnstileReady, timingTable, until } = await import('./verify-harness.ts')
const { startMcpWorker } = await import('./verify-mcp-worker.ts')

const SHOTS = process.env.VERIFY_SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })
const w = await startMcpWorker(PORT, 'sc')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let page: Page | undefined

/** The screen as it is: a full-page capture would resize the board. Waits for the slide-in to end. */
async function screen(p: Page, name: string) {
  if (!SHOTS) return
  await p.waitForTimeout(350)
  await p.screenshot({ path: `${SHOTS}/${name}.png` })
}

const text = (words: string, y: number, size: number, color: string) => ({
  type: 'text', text: words, x: 0.08, y, w: 0.84, size, font: 'Inter', weight: 700, align: 'left', color, rotation: 0, opacity: 1, background: null, outline: null,
})
const messages = () => d1Rows('SELECT c.slide_id, c.resolved_at, m.id, m.body FROM carousel_comment_message m JOIN carousel_comment c ON c.id = m.comment_id ORDER BY m.created_at, m.rowid') as { slide_id: string; resolved_at: number | null; id: string; body: string }[]
const saved = (body: string, gone = false) => until(`"${body}" ${gone ? 'gone from' : 'in'} D1`, () => (messages().some((m) => m.body === body) !== gone ? true : null), 8000)

/** A plain picture, drawn by the browser. */
const slidePicture = async (p: Page, color: string) =>
  Buffer.from(
    await p.evaluate((color) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 })
      const context = canvas.getContext('2d')!
      context.fillStyle = color
      context.fillRect(0, 0, 640, 480)
      return canvas.toDataURL('image/png').split(',')[1]
    }, color),
    'base64',
  )

try {
  d1Rows(`INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('sc_u1', 'Dana', 'creator', 1)`)
  const carouselId = crypto.randomUUID()
  const blank = await w.call('create_carousel', { brandId: 'sc_b1', title: 'Batch a week of posts', requestId: carouselId })
  const made = await w.call('create_frame', {
    carouselId,
    batchId: crypto.randomUUID(),
    frames: [
      ['#f6d44b', 'Batch a week of posts in 2 hours', '#18181b'],
      ['#ffffff', 'Pick one idea, not seven', '#18181b'],
      ['#16382b', '120 minutes, split three ways', '#ffffff'],
      ['#18181b', 'A draft for later', '#ffffff'],
    ].map(([background, words, color]) => ({ background, layers: [text(words, 0.12, 0.1, color), text('Swipe for how', 1.05, 0.05, color)] })),
  })
  const [one, two, three, board] = made.frameIds as string[]
  const empty = ((await w.call('get_carousel', { carouselId })).slides as { id: string }[]).map((s) => s.id)
  await w.call('update_carousel', {
    carouselId,
    batchId: crypto.randomUUID(),
    ops: [...[one, two, three].map((slideId, toIndex) => ({ op: 'slide.link', slideId, toIndex, swap: false })), ...empty.map((slideId) => ({ op: 'slide.remove', slideId }))],
  })
  const url = String(blank.url)

  const guest = await browser.newContext()
  guest.setDefaultTimeout(10_000)
  page = await guest.newPage()
  await page.goto(`${w.base}/login`)
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Email me a login code instead' }).click()
  await page.getByLabel('Email').fill('sc-1@example.com')
  const since = w.log().length
  await submitWhenTurnstileReady(page, 'Email me a code')
  await page.getByLabel('Code').fill(await codeSentTo(w.log, 'sc-1@example.com', since))
  await page.getByRole('button', { name: 'Log in', exact: true }).click()
  await page.waitForURL((to) => !to.pathname.startsWith('/login'))
  const storageState = await guest.storageState()
  await guest.close()

  const open = async (width: number, height: number, phone = false) => {
    const context = await browser.newContext({ viewport: { width, height }, storageState, ...(phone && { hasTouch: true, isMobile: true }) })
    context.setDefaultTimeout(10_000)
    const p = await context.newPage()
    await p.goto(url)
    await hydrated(p, '[data-workspace]')
    await p.locator('[data-board-frame]').first().waitFor()
    return p
  }
  const slide = (p: Page, id: string) => p.locator(`[data-board-frame="${id}"]`)
  const at = async (target: Locator, x: number, y: number) => {
    const box = (await target.boundingBox())!
    return [box.x + x * box.width, box.y + y * box.height] as const
  }
  const pins = (p: Page) => p.locator('[data-pin]')
  const count = (what: string, locator: Locator, n: number) => until(what, async () => ((await locator.count()) === n ? true : null), 6000).then(() => ok(what))
  const onScreen = async (p: Page, locator: Locator) => {
    const box = (await locator.boundingBox())!
    const { width, height } = p.viewportSize()!
    return box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height
  }

  section('Add a comment, at 1440px')
  page = await open(1440, 900)
  const p = page
  const panel = p.getByRole('complementary', { name: 'Comments' })
  const inspector = p.getByRole('region', { name: 'Inspector' })
  const tool = p.getByRole('button', { name: 'Comment', exact: true })
  const box = panel.getByRole('textbox', { name: 'Add a comment' })
  await inspector.waitFor()
  await p.keyboard.press('c')
  await p.getByText('Click a slide to comment').waitFor()
  expectEqual('C turns the tool on, and the panel takes the inspector’s place', JSON.stringify([await tool.getAttribute('aria-pressed'), await panel.count(), await inspector.count()]), '["true",1,0]')
  const [x1, y1] = await at(slide(p, one), 0.5, 0.2)
  await p.mouse.move(x1, y1)
  await p.mouse.move(x1 + 1, y1)
  await p.locator('.border-dashed.border-brand-500').first().waitFor()
  await screen(p, '01-comment-tool')
  const workspace = (await p.locator('[data-workspace]').boundingBox())!
  await p.mouse.click(workspace.x + 20, workspace.y + 200)
  await p.getByText('Pins go on a slide').waitFor()
  expectEqual('a click beside the slides adds nothing', await p.locator('[data-draft-pin]').count(), 0)
  const before = await slide(p, one).boundingBox()
  await p.mouse.move(workspace.x + 10, workspace.y + 200)
  await p.mouse.down()
  await p.mouse.move(workspace.x + 50, workspace.y + 210, { steps: 4 })
  await p.mouse.up()
  expectEqual('a drag with the tool on pans', Math.round((await slide(p, one).boundingBox())!.x - before!.x), 40)
  await p.mouse.click(...(await at(slide(p, one), 0.5, 0.2)))
  await p.locator('[data-draft-pin]').waitFor()
  expectEqual('a click on a slide drops a pin and the box has the focus', await box.evaluate((el) => el === document.activeElement), true)
  await p.keyboard.type('c four lines t')
  await p.keyboard.press('Shift+Enter')
  await p.keyboard.type('feels heavy')
  await screen(p, '02-write-comment')
  expectEqual('shortcuts do not fire while typing, and Shift+Enter breaks the line', await box.inputValue(), 'c four lines t\nfeels heavy')
  await p.keyboard.press('Enter')
  await pins(p).waitFor()
  await saved('c four lines t\nfeels heavy')
  const added = d1Rows('SELECT slide_id, layer_id, x, y FROM carousel_comment')[0]
  expectEqual('Enter saves it on that slide and layer, where the click was', JSON.stringify([added.slide_id === one, typeof added.layer_id, Number(added.x).toFixed(1), Number(added.y).toFixed(1)]), '[true,"string","0.5","0.2"]')
  expectEqual('no slide was selected on the way', await p.locator('[data-workspace] [aria-current=true]').count(), 0)

  section('Reply, edit, delete')
  const reply = panel.getByRole('textbox', { name: 'Reply' })
  expectEqual('the thread opens with its reply box ready', await reply.evaluate((el) => el === document.activeElement), true)
  await p.keyboard.type('Three would do')
  await p.keyboard.press('Enter')
  await saved('Three would do')
  expectEqual('the reply box stays, empty and focused', await reply.evaluate((el: HTMLTextAreaElement) => el === document.activeElement && el.value === ''), true)
  await p.keyboard.type('A second reply')
  await p.keyboard.press('Enter')
  await saved('A second reply')
  const message = (words: string) => panel.locator('.group\\/message', { hasText: words })
  await message('Three would do').hover()
  await message('Three would do').getByRole('button', { name: 'Edit' }).click()
  await panel.getByRole('textbox', { name: 'Edit your comment' }).fill('Two would do')
  await p.keyboard.press('Enter')
  await saved('Two would do')
  ok('an edit saves')
  await message('Two would do').hover()
  await message('Two would do').getByRole('button', { name: 'Edit' }).click()
  await p.keyboard.type('Not this')
  await p.keyboard.press('Escape')
  expectEqual('Escape leaves an edit alone and the thread open', JSON.stringify([await message('Two would do').count(), await reply.count()]), '[1,1]')
  await message('Two would do').hover()
  await message('Two would do').getByRole('button', { name: 'Delete' }).click()
  const toast = p.locator('p[role=status]', { hasText: 'deleted' })
  await toast.getByText('Reply deleted').waitFor()
  expectEqual('a deleted reply leaves at once', await message('Two would do').count(), 0)
  await screen(p, '03-reply-deleted')
  await toast.getByRole('button', { name: 'Undo' }).click()
  await message('Two would do').waitFor()
  expectEqual('Undo brings it back, and it never left the server', messages().some((m) => m.body === 'Two would do'), true)
  await message('A second reply').hover()
  await message('A second reply').getByRole('button', { name: 'Delete' }).click()

  section('Reload')
  await saved('A second reply', true)
  ok('a delete is sent when its toast ends')
  await p.reload()
  await hydrated(p, '[data-workspace]')
  await count('the comment is there after a reload', pins(p), 1)
  await p.keyboard.press('Escape')
  await pins(p).click()
  await message('Two would do').waitFor()
  expectEqual('under the creator’s name', await message('Two would do').locator('bdi').textContent(), 'Dana')
  await pins(p).click()
  await panel.waitFor({ state: 'detached' })
  ok('a click on the open pin closes the panel')

  section('By keyboard, and on a board frame')
  await p.keyboard.press('c')
  await slide(p, two).getByRole('button', { name: 'Slide 2', exact: true }).focus()
  await p.keyboard.press('Enter')
  await box.fill('Swap this for captions')
  await p.keyboard.press('Enter')
  await saved('Swap this for captions')
  const centre = d1Rows(`SELECT x, y FROM carousel_comment WHERE slide_id = '${two}'`)[0]
  expectEqual('Enter on a focused slide places it at the centre', JSON.stringify([Number(centre.x).toFixed(2), Number(centre.y).toFixed(2)]), '["0.50","0.50"]')
  // Far enough out that the board frame below the slides shows too.
  for (let i = 0; i < 5; i++) await p.getByRole('button', { name: 'Zoom out' }).click()
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')
  await tool.click()
  await slide(p, board).getByRole('button', { name: 'Frame', exact: true }).focus()
  await p.keyboard.press('Enter')
  await box.fill('Use this one next week')
  await p.keyboard.press('Enter')
  await saved('Use this one next week')
  expectEqual('threads are grouped by slide, then the board', JSON.stringify(await panel.locator('h3').allTextContents()), '["Slide 1","Slide 2","Frame"]')
  expectEqual('Resolve is in view in an open thread', await onScreen(p, panel.locator('[data-open]').getByRole('button', { name: 'Resolve' })), true)
  await p.keyboard.press('Escape')

  section('The panel and the inspector')
  await p.getByRole('button', { name: '1 comment on Slide 1' }).click()
  await panel.waitFor()
  const still = (await slide(p, one).boundingBox())!.x
  await slide(p, one).click({ position: { x: 20, y: 150 } })
  await inspector.waitFor()
  expectEqual('selecting a slide closes the comments', await panel.count(), 0)
  expectEqual('the slide stays where it was', Math.abs((await slide(p, one).boundingBox())!.x - still) < 2, true)
  const dot = async () => (await p.locator(`[data-pin]`).first().boundingBox())!.width
  await until('dots on the slide being edited', async () => ((await dot()) < 20 ? true : null), 3000)
  ok('its pins step back to dots')
  await screen(p, '04-editing-a-slide')
  await pins(p).first().click()
  await panel.waitFor()
  expectEqual('opening a comment closes the inspector', await inspector.count(), 0)
  await p.keyboard.press('Delete')
  await p.getByRole('button', { name: '1 comment on Slide 1' }).press('Delete')
  expectEqual('Delete on a pin or a count does not delete the slide behind it', await slide(p, one).count(), 1)
  await p.keyboard.press('Escape')
  await inspector.waitFor()
  ok('Escape closes the comments first, and the slide stays selected')

  section('Resolve and reopen')
  await pins(p).first().click()
  await panel.locator('[data-open]').getByRole('button', { name: 'Resolve' }).click()
  await p.getByText('Comment resolved').waitFor()
  await count('a resolved comment leaves the board', p.locator(`[data-pin="${messages()[0].id}"]`), 0)
  await p.getByRole('button', { name: 'Undo', exact: true }).last().click()
  await count('Undo reopens it', p.locator(`[data-pin="${messages()[0].id}"]`), 1)
  await panel.getByRole('article', { name: 'Comment 1 on Slide 1' }).getByRole('button', { name: 'Resolve' }).click()
  await panel.getByRole('button', { name: 'Show resolved (1)' }).click()
  await panel.getByRole('button', { name: 'Reopen' }).waitFor()
  expectEqual('the board never scrolls', await p.locator('[data-workspace]').evaluate((el) => el.scrollLeft + el.scrollTop), 0)
  await screen(p, '05-resolved')
  await until('resolved in D1', () => (messages()[0].resolved_at ? true : null))
  await panel.getByRole('button', { name: 'Reopen' }).click()
  await until('reopened in D1', () => (messages()[0].resolved_at ? null : true))
  ok('Reopen brings it back')

  section('A deleted slide')
  await slide(p, two).click({ position: { x: 20, y: 150 } })
  await inspector.waitFor()
  await p.keyboard.press('Delete')
  await count('its pin goes with the slide', p.getByRole('button', { name: /^Comment 1 on Slide 2/ }), 0)
  await p.locator('body').press('ControlOrMeta+z')
  await count('undo brings both back', p.getByRole('button', { name: 'Comment 1 on Slide 2', exact: true }), 1)

  section('A save that fails')
  await p.route(/\/_serverFn\//, (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await p.getByRole('button', { name: 'Comment 1 on Slide 2', exact: true }).click()
  await reply.fill('Words worth keeping')
  await reply.press('Enter')
  await p.getByRole('alert').getByText('That didn’t save').waitFor()
  await until('the words back in the box', async () => ((await reply.inputValue()) === 'Words worth keeping' ? true : null), 3000)
  ok('a failed reply keeps its words')
  await p.unroute(/\/_serverFn\//)

  let cut = () => {}
  const offline = new Promise<void>((resolve) => (cut = resolve))
  await p.route(/\/_serverFn\//, async (route) => (route.request().method() === 'POST' ? (await offline, route.abort()) : route.continue()))
  const drop = async (words?: string) => {
    if ((await tool.getAttribute('aria-pressed')) === 'false') await tool.click()
    await p.mouse.click(...(await at(slide(p, two), 0.8, 0.8)))
    if (words) await box.fill(words)
    if (words) await box.press('Enter')
  }
  await drop('First one')
  await drop('Second one')
  cut()
  await until('the last comment back in the box', async () => ((await box.count()) && (await box.inputValue()) === 'Second one' ? true : null), 5000)
  await box.press('Escape')
  await drop()
  expectEqual('two comments that failed together both keep their words', await box.inputValue(), 'First one')
  await box.press('Escape')
  await p.keyboard.press('Escape')
  await p.unroute(/\/_serverFn\//)
  await p.getByRole('button', { name: 'Comment 1 on Slide 2', exact: true }).click()
  await reply.press('Enter')
  await saved('Words worth keeping')
  expectEqual('sending again saves it once', messages().filter((m) => m.body === 'Words worth keeping').length, 1)

  section('The agent answers')
  await reply.fill('A draft I am still typing')
  const thread = messages().find((m) => m.body === 'Swap this for captions')!
  await w.rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } })
  await w.call('reply_to_slide_comments', { carouselId, replies: [{ commentId: thread.id, messageId: crypto.randomUUID(), text: 'Done. It is about captions now.' }] })
  await message('Done. It is about captions now.').waitFor()
  expectEqual('its reply arrives without a reload, under its name', await message('Done. It is about captions now.').locator('bdi').textContent(), 'Claude')
  expectEqual('the unsent words are still there', await reply.inputValue(), 'A draft I am still typing')
  await count('its pin turns white', p.getByRole('button', { name: 'Comment 1 on Slide 2, answered by your agent' }), 1)
  await screen(p, '06-thread')
  await reply.fill('')

  section('The prompt for the agent')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')
  d1Rows(`UPDATE mcp_oauth_grant SET revoked_at = 1 WHERE user_id = 'sc_u1'`)
  await screen(p, '07-pins')
  const address = p.getByRole('button', { name: 'Address 2 comments with AI' })
  await address.click()
  const dialog = p.getByRole('dialog', { name: 'Address comments with AI' })
  await dialog.getByText('Waiting for your agent to connect').waitFor()
  expectEqual('with no agent, it shows how to connect one', (await dialog.textContent())!.includes('list_slide_comments'), false)
  d1Rows(`UPDATE mcp_oauth_grant SET revoked_at = NULL WHERE user_id = 'sc_u1'`)
  await w.call('verify_connection', {})
  await dialog.getByRole('button', { name: 'Show all' }).click()
  await dialog.locator('pre', { hasText: 'Address my comments' }).waitFor()
  await dialog.getByRole('button', { name: 'Show all' }).click().catch(() => {})
  expectEqual('once one connects, the prompt names the carousel', (await dialog.locator('pre').textContent())!.includes(carouselId), true)
  await screen(p, '08-prompt')
  await p.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })

  section('The board as a whole')
  const marker = p.locator('[data-board-comments]')
  expectEqual('no marker without a comment on the board', await marker.count(), 0)
  await tool.click()
  await p.getByRole('button', { name: 'Comment on the board' }).waitFor()
  await screen(p, '16-board-hint')
  const pinned = await pins(p).count()
  await p.getByRole('button', { name: 'Comment on the board' }).click()
  expectEqual('the box opens under Board, with the focus and no pin', JSON.stringify([await panel.locator('section', { has: p.getByRole('textbox', { name: 'Add a comment' }) }).locator('h3').textContent(), await box.evaluate((el) => el === document.activeElement), await p.locator('[data-draft-pin]').count()]), '["Board",true,0]')
  await box.fill('Warmer colors everywhere')
  await screen(p, '17-board-write')
  await box.press('Enter')
  await saved('Warmer colors everywhere')
  const whole = d1Rows('SELECT id, x, y, layer_id FROM carousel_comment WHERE slide_id IS NULL')
  expectEqual('it is saved with no slide, place or layer', JSON.stringify(whole.map(({ x, y, layer_id }) => [x, y, layer_id])), '[[null,null,null]]')
  expectEqual('no pin is drawn, and the board has a marker', JSON.stringify([await pins(p).count() - pinned, await marker.getAttribute('aria-label')]), '[0,"1 comment on the board"]')
  expectEqual('its thread comes first', (await panel.locator('h3').allTextContents())[0], 'Board')
  await reply.fill('Start with slide 1')
  await reply.press('Enter')
  await saved('Start with slide 1')
  await w.call('reply_to_slide_comments', { carouselId, replies: [{ commentId: whole[0].id, messageId: crypto.randomUUID(), text: 'All slides are warmer now.' }] })
  await message('All slides are warmer now.').waitFor()
  await panel.getByRole('article', { name: 'Comment 1 on the board, answered by your agent' }).waitFor()
  ok('the creator and the agent go back and forth in it, live')
  await screen(p, '18-board-thread')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  expectEqual('the focus goes to its marker when it closes', await marker.evaluate((el) => el === document.activeElement), true)
  await screen(p, '19-board-marker')
  await marker.click()
  await panel.locator('[data-open]').getByRole('button', { name: 'Resolve' }).click()
  await count('Resolve takes the marker away', marker, 0)
  await until('resolved in D1', () => (messages().some((m) => m.id === whole[0].id && m.resolved_at) ? true : null))
  await p.getByRole('button', { name: 'Undo', exact: true }).last().click()
  await count('Undo brings it back', marker, 1)
  await until('reopened in D1', () => (messages().some((m) => m.id === whole[0].id && m.resolved_at) ? null : true))
  await tool.click()
  await p.getByRole('button', { name: 'Comment on the board' }).click()
  await box.fill('Never mind')
  await box.press('Enter')
  await saved('Never mind')
  await message('Never mind').hover()
  await message('Never mind').getByRole('button', { name: 'Delete' }).click()
  await p.getByText('Comment deleted').waitFor()
  await saved('Never mind', true)
  expectEqual('a deleted one goes, and the other stays', await marker.getAttribute('aria-label'), '1 comment on the board')
  await p.keyboard.press('Escape')

  section('Files on a comment')
  const picture = (color: string) => slidePicture(p, color)
  const [red, green] = [await picture('#dc2626'), await picture('#16a34a')]
  const named = (name: string, mimeType: string, buffer: Buffer) => ({ name, mimeType, buffer })
  // Two parts of an upload.
  const big = Buffer.alloc(26 * 1024 ** 2, 7)
  const picker = panel.locator('[data-open] input[type=file]')
  const sendFiles = panel.locator('[data-open]').getByRole('button', { name: 'Send' })
  const rows = panel.locator('[data-open] form li')
  const attached = (where: string) => d1Rows(`SELECT b.id, b.file_name, b.kind, b.status FROM carousel_comment_attachment a JOIN brand_asset b ON b.id = a.asset_id JOIN carousel_comment_message m ON m.id = a.message_id WHERE ${where} ORDER BY a.position`) as { id: string; file_name: string; kind: string; status: string }[]
  await tool.click()
  await p.getByRole('button', { name: 'Comment on the board' }).click()
  // Held until the row was seen, so that a fast computer doesn't skip it.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await p.route('**/api/uploads/*/parts/*', async (route) => (await held, route.continue()))
  await picker.setInputFiles([named('red.png', 'image/png', red), named('notes.txt', 'text/plain', Buffer.from('Use the logo from page 2')), named('brand.pdf', 'application/pdf', Buffer.from('%PDF-1.4')), named('source.sketch', '', big), named('green.png', 'image/png', green), named('clip.mp4', 'video/mp4', readFileSync('scripts/fixtures/talking.mp4')), named('wrong.png', 'image/png', green)])
  await count('seven files of any type are in the box', rows, 7)
  await rows.getByText('Uploading, 0%').first().waitFor()
  await box.fill('Match these')
  expectEqual('Send waits for the uploads', await sendFiles.isDisabled(), true)
  await screen(p, '24-files-uploading')
  release()
  await panel.getByRole('button', { name: 'Remove wrong.png' }).click()
  await until('uploaded', async () => ((await sendFiles.isEnabled()) ? true : null), 20_000)
  await p.unroute('**/api/uploads/*/parts/*')
  await screen(p, '25-files-ready')
  await box.press('Enter')
  await saved('Match these')
  const sent = attached(`m.body = 'Match these'`)
  expectEqual('they are saved on the comment in order, without the removed one', sent.map((a) => a.file_name).join(), 'red.png,notes.txt,brand.pdf,source.sketch,green.png,clip.mp4')
  expectEqual('and in Uploads, each as its kind', sent.map((a) => `${a.kind} ${a.status}`).join(), 'photo ready,file ready,file ready,file ready,photo ready,video ready')
  const served = (id: string) => `${w.base}/api/brands/sc_b1/assets/${id}/file`
  const source = await p.request.get(served(sent[3].id))
  expectEqual('a file of two parts comes back whole', (await source.body()).equals(big), true)
  await message('Match these').getByRole('button', { name: 'Show 3 more files' }).waitFor()
  await screen(p, '26-files-sent')
  await message('Match these').getByRole('button', { name: 'Open red.png' }).click()
  const viewer = p.locator('dialog[open]')
  await viewer.getByText('red.png').first().waitFor()
  await screen(p, '27-file-open')
  await p.keyboard.press('ArrowRight')
  await viewer.getByText('Use the logo from page 2').waitFor()
  await p.keyboard.press('Escape')
  await count('a file opens full screen, the arrows go through them, and Escape closes only that', viewer, 0)
  expectEqual('the thread is still open', await panel.locator('article[data-open]').count(), 1)

  const give = (target: Locator, type: 'paste' | 'drop', name: string) =>
    target.evaluate(
      (el, [type, name, data]) => {
        const files = new DataTransfer()
        files.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type: 'image/png' }))
        const init = { bubbles: true, cancelable: true }
        el.dispatchEvent(type === 'paste' ? new ClipboardEvent('paste', { ...init, clipboardData: files }) : new DragEvent('drop', { ...init, dataTransfer: files }))
      },
      [type, name, green.toString('base64')] as const,
    )
  await p.route('**/api/uploads/*/parts/*', (route) => route.abort())
  await give(reply, 'paste', 'pasted.png')
  await rows.getByText('Didn’t upload.').waitFor({ timeout: 15_000 })
  expectEqual('an upload that fails says so, and keeps Send off', await sendFiles.isDisabled(), true)
  await screen(p, '28-file-failed')
  await p.unroute('**/api/uploads/*/parts/*')
  await rows.getByRole('button', { name: 'Try again' }).click()
  await give(panel.locator('h2'), 'drop', 'dropped.png')
  await until('both uploaded', async () => ((await rows.count()) === 2 && (await sendFiles.isEnabled()) ? true : null))
  await sendFiles.click()
  await until('the reply in D1', () => (attached(`m.body = ''`).map((a) => a.file_name).join() === 'pasted.png,dropped.png' ? true : null))
  ok('pasted and dropped files make a reply without words')

  const filesThread = messages().find((m) => m.body === 'Match these')!.id
  const local = join(mkdtempSync(join(tmpdir(), 'glendy-verify-')), "it's done.png")
  writeFileSync(local, red)
  const asked = await w.call('request_slide_comment_attachments', { carouselId, files: [{ fileName: local, contentType: 'image/png', sizeBytes: red.length }] })
  const [slot] = asked.uploads as { uploadId: string; uploadCommand: string }[]
  execFileSync('sh', ['-c', slot.uploadCommand])
  await w.call('reply_to_slide_comments', { carouselId, replies: [{ commentId: filesThread, messageId: crypto.randomUUID(), text: 'This is the new red.', uploadIds: [slot.uploadId] }] })
  const answer = message('This is the new red.')
  const drawn = (scope: Locator) => until('its picture', async () => ((await scope.locator('li img').first().evaluate((el: HTMLImageElement) => el.naturalWidth)) > 0 ? true : null))
  await drawn(answer)
  await screen(p, '29-agent-file')
  ok('the agent’s file appears with its reply, live')
  await p.reload()
  await hydrated(p, '[data-workspace]')
  await marker.click()
  await panel.locator('article', { hasText: 'Match these' }).click({ position: { x: 150, y: 14 } })
  await drawn(message('Match these'))
  ok('after a reload the files come from the server')
  await message('Match these').hover()
  await message('Match these').getByRole('button', { name: 'Delete' }).click()
  await saved('Match these', true)
  expectEqual('deleting the comment leaves its files in Uploads', [attached('1 = 1').length, (await p.request.get(served(sent[0].id))).status()].join(), '0,200')
  await p.keyboard.press('Escape')

  section('The files in Uploads')
  const clip = sent[5].id
  const [{ sheets }] = await until('the transcript and storyboard of the video', () => {
    const read = d1Rows(`SELECT (SELECT count(*) FROM brand_asset_storyboard s WHERE s.asset_id = t.asset_id) AS sheets FROM brand_asset_transcript t WHERE t.asset_id = '${clip}'`) as { sheets: number }[]
    return read[0]?.sheets >= 1 && (d1Rows(`SELECT status FROM brand_asset_analysis WHERE asset_id = '${clip}'`) as { status: string }[])[0].status !== 'working' ? read : null
  }, 120_000)
  ok(`the video from the comment is transcribed, with ${sheets} storyboard image(s)`)
  await p.getByRole('button', { name: 'Uploads', exact: true }).click()
  const inPanel = p.getByRole('list', { name: 'Your uploads' })
  await inPanel.locator('li').first().waitFor()
  const tiles = await inPanel.locator('li').count()
  expectEqual('the panel lists all nine files', tiles, 9)
  await screen(p, '30-uploads-panel')
  const slidesBefore = await p.locator('[data-board-frame]').count()
  await inPanel.getByRole('button', { name: 'Open brand' }).click()
  await viewer.getByText('brand').first().waitFor()
  await p.keyboard.press('Escape')
  await count('a click on a file that is no photo opens it', viewer, 0)
  expectEqual('and puts nothing on the board', await p.locator('[data-board-frame]').count(), slidesBefore)
  await p.goto(`${w.base}/uploads`)
  await hydrated(p, 'main input[type=search]')
  const page9 = p.getByRole('list', { name: 'Your uploads' })
  await count('the Uploads page has them too', page9.locator('> li'), 9)
  await screen(p, '31-uploads-page')
  const { name } = (d1Rows(`SELECT coalesce(name, 'clip') AS name FROM brand_asset WHERE id = '${clip}'`) as { name: string }[])[0]
  await page9.getByRole('button', { name: `Open ${name}`, exact: true }).click()
  const detail = p.getByRole('complementary', { name })
  await detail.getByRole('heading', { name: 'Transcript' }).waitFor()
  await until('the storyboard is drawn', async () => ((await detail.getByRole('button', { name: /^Storyboard, from/ }).first().locator('img').evaluate((el: HTMLImageElement) => el.naturalWidth)) > 0 ? true : null))
  await screen(p, '32-video-detail')
  await detail.getByRole('button', { name: 'Storyboard, from 0:00' }).click()
  await viewer.locator('img').first().waitFor()
  await screen(p, '33-storyboard')
  await p.keyboard.press('Escape')
  await detail.getByRole('button', { name: `Open ${name} full screen` }).or(detail.getByRole('button', { name: `Open ${name}`, exact: true })).click()
  await until('the video plays', async () => ((await viewer.locator('video').evaluate((el: HTMLVideoElement) => el.readyState)) >= 2 ? true : null))
  await screen(p, '34-video-open')
  await p.keyboard.press('Escape')
  await page9.getByRole('checkbox', { name: `Select ${name}` }).click()
  const tray = p.getByRole('region', { name: 'Selected uploads' })
  await tray.waitFor()
  expectEqual('a video alone makes no carousel', await tray.getByRole('button', { name: /^Make a carousel/ }).count(), 0)
  await p.goto(url)
  await hydrated(p, '[data-workspace]')

  section('At 1100px')
  await p.setViewportSize({ width: 1100, height: 800 })
  await p.getByRole('button', { name: 'Text', exact: true }).click()
  await p.waitForTimeout(400)
  const narrow = (await p.locator('[data-workspace]').boundingBox())!
  await p.keyboard.press('c')
  await panel.waitFor()
  const covering = (await panel.boundingBox())!
  expectEqual('the panel covers the tool panel, and the board stays put', JSON.stringify([covering.x < narrow.x, (await p.locator('[data-workspace]').boundingBox())!.width === narrow.width]), '[true,true]')
  await screen(p, '09-narrow')
  await p.keyboard.press('Escape')

  section('Arabic')
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.goto(`${w.base}/carousels`)
  await hydrated(p, 'aside button[aria-haspopup=menu]:not([role])')
  await pickLanguage(p, 'العربية')
  await p.waitForFunction(() => document.documentElement.dir === 'rtl')
  await p.goto(url)
  await hydrated(p, '[data-workspace]')
  await pins(p).first().waitFor()
  await p.keyboard.press('Escape')
  await p.waitForTimeout(300)
  const lone = (await slide(p, one).boundingBox())!.x
  await pins(p).first().click()
  const side = p.locator('aside[data-comments]')
  await side.waitFor()
  await p.waitForTimeout(400)
  const [send, words] = [await side.locator('[data-open] form button[type=submit]').boundingBox(), await side.locator('[data-open] textarea').evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))]
  expectEqual('the send button has its own room at the end of the box', words > send!.width, true)
  expectEqual('the panel is on the left', (await side.boundingBox())!.x < (await p.locator('[data-workspace]').boundingBox())!.x, true)
  const shifted = (await slide(p, one).boundingBox())!.x
  const edge = (await p.locator('[data-workspace]').boundingBox())!.x
  expectEqual('the slide stays where it was, or just clears the panel', Math.abs(shifted - lone) < 2 || Math.abs(shifted - edge - 16) < 3, true)
  await screen(p, '10-rtl')
  await p.context().close()

  section('A phone, at 390px')
  page = await open(390, 844, true)
  const m = page
  await pins(m).first().waitFor()
  await screen(m, '11-phone-pins')
  const start = (await slide(m, one).boundingBox())!
  const drawer = m.getByRole('complementary', { name: 'Comments' })
  const toolSize = (await m.getByRole('button', { name: 'Comment', exact: true }).boundingBox())!
  expectEqual('the tool is a 44px button', JSON.stringify([toolSize.width, toolSize.height]), '[44,44]')
  await m.getByRole('button', { name: 'Comment', exact: true }).tap()
  await m.getByText('Tap a slide to comment').waitFor()
  await m.touchscreen.tap(...(await at(slide(m, one), 0.7, 0.8)))
  await drawer.waitFor()
  await m.waitForTimeout(400)
  const above = async (pin: Locator) => {
    const mark = (await pin.boundingBox())!
    return mark.y > 0 && mark.y + mark.height <= (await drawer.boundingBox())!.y
  }
  expectEqual('the new pin shows above the drawer', await above(m.locator('[data-draft-pin]')), true)
  expectEqual('the Final Carousel strip makes room', await m.getByRole('region', { name: 'Final Carousel' }).count(), 0)
  await drawer.getByRole('textbox', { name: 'Add a comment' }).fill('Too low on a phone')
  await screen(m, '12-phone-write')
  await drawer.getByRole('button', { name: 'Send' }).tap()
  await drawer.waitFor({ state: 'detached' })
  await saved('Too low on a phone')
  // A selected slide, as the first one was at the start, sits 2px higher.
  await until('the board back as it was', async () => {
    const now = (await slide(m, one).boundingBox())!
    return Math.abs(now.x - start.x) < 3 && Math.abs(now.y - start.y) < 3 ? true : null
  }, 3000)
  ok('sending closes the drawer, and the board goes back')
  await m.getByRole('button', { name: 'Comment 2 on Slide 1' }).tap()
  await drawer.getByRole('heading', { name: 'Slide 1' }).waitFor()
  await m.waitForTimeout(400)
  expectEqual('a pin opens one thread, above the drawer', JSON.stringify([await drawer.getByRole('article').count(), await above(m.getByRole('button', { name: 'Comment 2 on Slide 1' }))]), '[1,true]')
  expectEqual('the drawer is at most 58% of the screen', (await drawer.boundingBox())!.height <= 844 * 0.58 + 1, true)
  await screen(m, '13-phone-thread')
  await drawer.getByRole('button', { name: 'All comments' }).tap()
  await drawer.getByRole('heading', { name: 'Comments', exact: true }).waitFor()
  await screen(m, '14-phone-list')
  await drawer.getByRole('article', { name: 'Comment 2 on Slide 1' }).tap({ position: { x: 120, y: 20 } })
  await drawer.getByRole('button', { name: 'Resolve' }).tap()
  await m.getByText('Comment resolved').waitFor()
  expectEqual('Resolve closes the drawer and offers Undo', JSON.stringify([await drawer.count(), await m.getByRole('button', { name: 'Undo', exact: true }).last().isVisible()]), '[0,true]')
  await until('resolved in D1', () => (messages().some((c) => c.body === 'Too low on a phone' && c.resolved_at) ? true : null))
  await screen(m, '15-phone-resolved')
  await m.getByRole('button', { name: 'Comment', exact: true }).tap()
  await m.getByRole('button', { name: 'All comments' }).tap()
  await drawer.getByRole('button', { name: 'Show resolved (1)' }).waitFor()
  ok('the resolved comments are reachable without a pin')

  section('The board as a whole, on a phone')
  await drawer.getByRole('button', { name: 'Close' }).tap()
  const mark = m.locator('[data-board-comments]')
  await mark.waitFor()
  await m.getByRole('button', { name: 'Comment', exact: true }).tap()
  await m.getByRole('button', { name: 'Comment on the board' }).waitFor()
  const hint = m.locator('p[role=status]', { hasText: 'Tap a slide' })
  expectEqual('the hint fits the screen', await onScreen(m, hint), true)
  await screen(m, '20-phone-board-hint')
  await m.getByRole('button', { name: 'Comment on the board' }).tap()
  await drawer.getByRole('heading', { name: 'Board' }).waitFor()
  await drawer.getByRole('textbox', { name: 'Add a comment' }).fill('Shorter overall')
  await screen(m, '21-phone-board-write')
  await drawer.getByRole('button', { name: 'Send' }).tap()
  await saved('Shorter overall')
  await count('sending closes the drawer', drawer, 0)
  await until('two on the marker', async () => ((await mark.getAttribute('aria-label')) === '2 comments on the board' ? true : null))
  await screen(m, '22-phone-board-marker')
  await mark.tap()
  await drawer.getByRole('article', { name: 'Comment 2 on the board' }).tap({ position: { x: 120, y: 20 } })
  await drawer.getByRole('heading', { name: 'Board' }).waitFor()
  await drawer.getByRole('textbox', { name: 'Reply' }).fill('Five slides at most')
  await drawer.locator('input[type=file]').setInputFiles([{ name: 'IMG_0412.png', mimeType: 'image/png', buffer: await slidePicture(m, '#548cff') }])
  await until('uploaded', async () => ((await drawer.getByRole('button', { name: 'Send' }).isEnabled()) ? true : null))
  await screen(m, '30-phone-file')
  await drawer.getByRole('button', { name: 'Send' }).tap()
  await saved('Five slides at most')
  await drawer.getByRole('button', { name: 'Open IMG_0412.png' }).tap()
  await m.locator('dialog[open]').getByRole('button', { name: 'Close' }).tap()
  await count('a file goes on a reply from a phone, and opens full screen', m.locator('dialog[open]'), 0)
  await screen(m, '23-phone-board-thread')
  await drawer.getByRole('button', { name: 'Resolve' }).tap()
  await until('resolved in D1', () => (messages().some((c) => c.body === 'Shorter overall' && c.resolved_at) ? true : null))
  expectEqual('its thread takes a reply, and Resolve leaves the other one', await mark.getAttribute('aria-label'), '1 comment on the board')
  await mark.tap()
  await drawer.locator('.group\\/message', { hasText: 'Warmer colors everywhere' }).getByRole('button', { name: 'Delete' }).tap()
  await count('deleting the last one takes the marker away', mark, 0)
  await saved('Warmer colors everywhere', true)
  expectEqual('the pins on the slides are still there', (await pins(m).count()) > 0, true)

  console.log(`\n${timingTable()}`)
  console.log(`\nALL PASS: ${checksPassed()} checks.${SHOTS ? ` Screenshots in ${SHOTS}` : ''}`)
} catch (error) {
  await failureShot(page)
  console.error(`FAIL ${error instanceof Error ? error.stack : String(error)}`)
  process.exitCode = 1
} finally {
  await browser.close()
  w.stop()
}
process.exit()
