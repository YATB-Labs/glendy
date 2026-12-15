// Slide takes for verify:flow (docs/design/slide-takes.md), on the carousel the editor journey edited: open slide 1's
// focus room, ask for takes, see a failed take written again, use a take and undo it; then ask from the editor's chat
// for one slide and for two, and once naming no slide. The fake AI server plans and writes the takes, and a local
// Chrome stands in for Browser Run to render each one.
import type { Page, Route } from 'playwright-core'
import { FAKE_AI_PORT } from './fake-ai.ts'
import type { CarouselDoc, Layer, Slide } from '../src/lib/carousel-doc.ts'
import { type Doc, d1Rows, expectEqual, ok, shots, until } from './verify-harness.ts'

const fakeAi = (path: string) => fetch(`http://localhost:${FAKE_AI_PORT}${path}`, { method: 'POST' })

export async function verifyTakes({ page, base, conversionId, carouselId }: { page: Page; base: string; conversionId: string; carouselId: string }) {
  const row = () => d1Rows(`select revision, doc from carousel where id = '${carouselId}'`)[0]
  const slide1 = () => (JSON.parse(String(row().doc)) as Doc).slides[0]
  const takes = () => d1Rows(`select name, status, attempt, origin from slide_take where carousel_id = '${carouselId}' order by rowid`)
  const region = page.getByRole('region', { name: 'Versions' })
  const card = (name: string) => region.getByRole('button', { name, exact: true })
  const composer = page.getByRole('textbox', { name: /^Message / })

  await fakeAi('/__fake/reset')
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()
  const before = slide1()
  await page.getByRole('link', { name: 'Edit this slide' }).click()
  await page.waitForURL(new RegExp(`/carousels/${conversionId}/${carouselId}/slides/${before.id}`))
  await page.getByText('No versions on this slide yet').waitFor()
  await shots(page, 'takes-empty')
  ok('Edit this slide on the focused slide opens its focus room, empty, with the app nav hidden')

  await fakeAi('/__fake/take-delay?ms=4000')
  await page.getByRole('button', { name: 'Show me new versions' }).click()
  await page.getByText('Writing…').first().waitFor()
  await region.locator('[data-cursor-layer]').first().waitFor()
  await page.getByRole('region', { name: 'Preview' }).locator('[data-cursor]').waitFor()
  expectEqual('no version is ready while its layers are drawn', await card('Big number').count(), 0)
  await shots(page, 'takes-writing')
  ok("a version being written is drawn layer by layer by Glendy's cursor, on its card and large in the preview")
  for (const name of ['Big number', 'Myth vs fact', 'Checklist']) await card(name).waitFor({ timeout: 60_000 })
  await page.getByText('✓ 3 versions in Round 1').waitFor()
  expectEqual(
    'an open ask makes 3 takes from the slide as it is, saved as the Original, and each is ready',
    JSON.stringify(takes().map((t) => `${t.origin}:${t.name}:${t.status}`)),
    JSON.stringify(['original:Original:ready', 'generated:Big number:ready', 'generated:Myth vs fact:ready', 'generated:Checklist:ready']),
  )
  const kinds = (await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as { provider: string; kind?: string }[]
  const calls = kinds.filter((k) => k.provider === 'anthropic-tool').map((k) => k.kind)
  // The takes are written in parallel, so only the plan's place is fixed.
  expectEqual('one plan, then a write and a check for each take', `${calls[0]} ${calls.slice(1).sort().join(',')}`, 'plan check,check,check,take,take,take')
  await shots(page, 'takes-round-1')

  await fakeAi('/__fake/take-delay?ms=0')
  await fakeAi('/__fake/fail-next-take')
  await card('Big number').click()
  await composer.fill('make the number smaller')
  await composer.press('Enter')
  const failed = page.getByRole('button', { name: 'Try again' })
  await failed.waitFor({ timeout: 60_000 })
  await shots(page, 'takes-failed')
  await failed.click()
  await page.getByText('✓ 1 version in Round 2').waitFor({ timeout: 60_000 })
  expectEqual('refining one take makes 1, and Try again writes it again as attempt 2', JSON.stringify(takes().at(-1)), JSON.stringify({ name: 'Big number', status: 'ready', attempt: 2, origin: 'generated' }))

  const revision = Number(row().revision)
  await card('Myth vs fact').click()
  await page.getByRole('region', { name: 'Preview' }).getByRole('button', { name: 'Use this version' }).click()
  await page.getByRole('status').filter({ hasText: 'now uses Myth vs fact' }).waitFor()
  await until('the take in the carousel', () => (Number(row().revision) > revision ? true : null), 15_000)
  const ops = JSON.parse(String(d1Rows(`select ops from carousel_revision where carousel_id = '${carouselId}' and revision = ${revision + 1}`)[0].ops)) as { op: string }[]
  expectEqual('Use this version is one slide.replace revision that keeps the slide id', `${ops.map((o) => o.op).join(',')} ${slide1().id}`, `slide.replace ${before.id}`)
  await page.getByText('Myth vs fact · in use').waitFor()
  await shots(page, 'takes-used')

  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await until('the undo', () => (JSON.stringify(slide1()) === JSON.stringify(before) ? true : null), 15_000)
  await page.getByText('Myth vs fact · in use').waitFor({ state: 'detached' })
  ok('Undo puts the slide back as it was, and in use moves back to the Original')

  await page.getByRole('link', { name: 'Tree' }).click()
  await region.getByText('Original', { exact: true }).waitFor()
  await shots(page, 'takes-tree')
  ok('the Tree view draws the same takes from the Original down')

  await page.getByRole('link', { name: '← All slides' }).click()
  await page.locator('[data-canvas]').waitFor()
  ok('All slides goes back to the editor')

  await verifyAskFromEditor({ page, conversionId, carouselId })
}

async function verifyAskFromEditor({ page, conversionId, carouselId }: { page: Page; conversionId: string; carouselId: string }) {
  const slides = () => (JSON.parse(String(d1Rows(`select doc from carousel where id = '${carouselId}'`)[0].doc)) as Doc).slides
  const [one, two, three] = slides()
  const glendy = page.getByRole('complementary', { name: 'Glendy' })
  const chat = glendy.getByRole('list', { name: 'Your conversation with Glendy' })
  const composer = glendy.getByRole('textbox', { name: /^Message / })
  const room = (slideId: string) => new RegExp(`/carousels/${conversionId}/${carouselId}/slides/${slideId}(\\?|$)`)
  const askCalls = async () => ((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as { kind?: string }[]).filter((k) => k.kind === 'ask').length
  const asks = () => d1Rows(`select status from carousel_ask where carousel_id = '${carouselId}' order by rowid`).map((r) => r.status)

  // An ask that names no slide: the fake asks which one with ask_questions, and the card docks over the composer.
  const questions = glendy.getByRole('region', { name: "glendy's questions" })
  const left = glendy.getByText('Okay, I left the slides as they are.')
  const asked = () => d1Rows(`select status, answers, reply from carousel_question where carousel_id = '${carouselId}' order by rowid`)
  await composer.fill('Make the number huge')
  await composer.press('Enter')
  await questions.getByText('Which slide do you mean?').waitFor({ timeout: 30_000 })
  await composer.waitFor({ state: 'detached' })
  expectEqual('an ask that names no slide puts the question in a card over the composer, and the ask waits', `${JSON.stringify(asks())} ${JSON.stringify(asked())}`, '["planning"] [{"status":"waiting","answers":null,"reply":null}]')
  await shots(page, 'takes-questions')
  await questions.getByRole('textbox', { name: /^Something else/ }).fill('none of them')
  await shots(page, 'takes-questions-something-else')
  await questions.getByRole('button', { name: 'Send' }).click()
  await left.waitFor({ timeout: 30_000 })
  await chat.getByRole('definition').getByText('“none of them”').waitFor()
  expectEqual(
    "Something else sends the creator's words, Glendy goes on from them, and nothing opens or starts",
    `${new URL(page.url()).pathname} ${JSON.stringify(asks())} ${JSON.stringify(asked().at(-1))} ${d1Rows(`select count(*) as n from take_request where ask_id is not null`)[0].n}`,
    `/carousels/${conversionId}/${carouselId} ["planned"] {"status":"answered","answers":"[{\\"picked\\":[],\\"text\\":\\"none of them\\"}]","reply":null} 0`,
  )
  await shots(page, 'takes-questions-answered')

  await composer.fill('Make it pop')
  await composer.press('Enter')
  await questions.getByText('Which slide do you mean?').waitFor({ timeout: 30_000 })
  await questions.focus()
  await page.keyboard.press('Escape')
  await glendy.getByRole('button', { name: '1 question waiting ↑' }).waitFor()
  expectEqual('Esc brings the composer back, focused, and saves nothing: the questions still wait', `${await composer.evaluate((el) => el === document.activeElement)} ${JSON.stringify(asked().at(-1))}`, 'true {"status":"waiting","answers":null,"reply":null}')
  await shots(page, 'takes-questions-reply')
  await composer.fill('the cover, I guess')
  await composer.press('Enter')
  await chat.getByText('the cover, I guess', { exact: true }).waitFor({ timeout: 30_000 })
  await until('the reply answers the questions', () => (asks().at(-1) === 'planned' ? true : null), 30_000)
  expectEqual('Reply in chat answers the waiting questions in the creator\'s own words instead of starting another ask', `${asks().length} ${JSON.stringify(asked().at(-1))}`, '2 {"status":"replied","answers":null,"reply":"the cover, I guess"}')

  await composer.fill('Make it pop more')
  await composer.press('Enter')
  await questions.getByRole('button', { name: /^Skip/ }).click()
  await chat.getByText('Skipped', { exact: true }).waitFor({ timeout: 30_000 })
  await until('the skipped ask to finish', () => (asks().at(-1) === 'planned' ? true : null), 30_000)
  expectEqual('Skip tells Glendy to go on without answers', JSON.stringify(asked().at(-1)), '{"status":"skipped","answers":null,"reply":null}')
  await shots(page, 'takes-questions-skipped')

  await fakeAi('/__fake/take-delay?ms=0')
  const before = await askCalls()
  // The message shows on Enter, before the server has it. Its send is held, then its answer is lost after the server
  // saved the ask: the message stays with Try again, which sends the same request key, so there is still one ask.
  const lightMode = 'Edit slide 2 to make it light mode'
  const saved = () => Number(d1Rows(`select count(*) as n from carousel_ask where carousel_id = '${carouselId}' and text = '${lightMode}'`)[0].n)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const loseAnswer = async (route: Route) => {
    if (!route.request().postData()?.includes(lightMode)) return route.fallback()
    await held
    await route.fetch()
    await route.abort('failed')
  }
  await page.route('**/_serverFn/**', loseAnswer)
  await composer.fill(lightMode)
  await composer.press('Enter')
  const bubble = chat.getByText(lightMode, { exact: true })
  await bubble.waitFor({ timeout: 1000 })
  expectEqual(
    "the message shows on Enter with Glendy's typing bubble and an empty composer, before the server has saved it",
    `${await bubble.count()} ${await chat.getByRole('status', { name: 'glendy is typing' }).isVisible()} "${await composer.inputValue()}" ${saved()}`,
    '1 true "" 0',
  )
  release()
  const again = chat.getByRole('listitem').filter({ hasText: lightMode }).getByRole('button', { name: 'Try again' })
  await chat.getByText('Not delivered').waitFor()
  await page.unroute('**/_serverFn/**', loseAnswer)
  expectEqual('a send whose answer is lost keeps the message, marked Not delivered with Try again under it', `${await bubble.count()} ${await again.count()} ${saved()}`, '1 1 1')
  await again.click()
  await chat.getByText('✓ 1 version in Round 1').waitFor({ timeout: 60_000 })
  expectEqual('Try again sends the same request key: one ask, and one message once the chat has it', `${await bubble.count()} ${saved()}`, '1 1')
  const turn = chat.getByRole('listitem').filter({ hasText: lightMode })
  expectEqual("the creator's message carries the chip of the slide Glendy understood", (await turn.locator('span span').allInnerTexts()).join(','), 'Slide 2')
  await shots(page, 'takes-ask-one')
  expectEqual(
    'an ask from the editor for one slide stays on the board: a make_versions turn and an answer, and one round from the slide as it is',
    `${new URL(page.url()).pathname} ${(await askCalls()) - before} ${JSON.stringify(d1Rows(`select slide_id, status from take_request where ask_id is not null`))} ${JSON.stringify(d1Rows(`select t.name, t.status from slide_take t join take_request r on r.id = t.request_id where r.ask_id is not null`))}`,
    `/carousels/${conversionId}/${carouselId} 2 [{"slide_id":"${two.id}","status":"planned"}] [{"name":"Light mode","status":"ready"}]`,
  )
  const revision = Number(d1Rows(`select revision from carousel where id = '${carouselId}'`)[0].revision)
  const answer = chat.getByRole('listitem').filter({ hasText: 'One version of slide 2.' })
  await answer.getByRole('link', { name: 'View edits' }).click()
  await page.waitForURL(room(two.id))
  await page.getByRole('region', { name: 'Preview' }).getByRole('button', { name: 'Use this version' }).click()
  await page.getByRole('status').filter({ hasText: 'Slide 2 now uses Light mode' }).waitFor()
  await chat.getByRole('listitem').filter({ hasText: 'One version of slide 2.' }).getByText('· in the carousel').waitFor()
  expectEqual("View edits opens the version picked in its slide's room, and Use this version puts it in the carousel as one revision", Number(d1Rows(`select revision from carousel where id = '${carouselId}'`)[0].revision), revision + 1)

  await page.getByRole('link', { name: '← All slides' }).click()
  await page.locator('[data-canvas]').waitFor()
  await fakeAi('/__fake/take-delay?ms=6000')
  await composer.fill('Make slides 1 and 3 light mode')
  await composer.press('Enter')
  await chat.getByText(/^Slide 1 · 1 writing$/).waitFor({ timeout: 30_000 })
  for (const n of [1, 3]) await page.locator(`[data-slide="${n}"] [data-cursor]`).waitFor({ timeout: 30_000 })
  expectEqual(
    "on the board, Glendy's cursor draws each slide being written over the slide it may replace, and the slide it isn't on stays as it is",
    `${await page.locator('[data-slide="1"] [data-old-version], [data-slide="3"] [data-old-version]').count()} ${await page.locator('[data-slide="2"] [data-cursor]').count()}`,
    '2 0',
  )
  await shots(page, 'takes-ask-two')
  ok('an ask from the editor for two slides stays on the board, with each slide writing')
  for (const n of [1, 3]) await chat.getByText(new RegExp(`^Slide ${n} · ✓ 1 version in Round \\d$`)).waitFor({ timeout: 60_000 })
  await until('the board settles to the carousel once the ask is done', async () => ((await page.locator('[data-cursor], [data-old-version]').count()) === 0 ? true : null), 15_000)
  expectEqual(
    'both slides finish their round, each from its own take_request of the one ask, and the board stays open',
    `${new URL(page.url()).pathname} ${JSON.stringify(d1Rows(`select r.slide_id, t.status from take_request r join slide_take t on t.request_id = r.id where r.ask_id = (select id from carousel_ask where carousel_id = '${carouselId}' order by rowid desc limit 1) order by r.rowid`))}`,
    `/carousels/${conversionId}/${carouselId} ${JSON.stringify([{ slide_id: one.id, status: 'ready' }, { slide_id: three.id, status: 'ready' }])}`,
  )
  await fakeAi('/__fake/take-delay?ms=0')
  await shots(page, 'takes-ask-two-done')
  await chat.getByRole('listitem').filter({ hasText: 'Make slides 1 and 3 light mode' }).last().locator('xpath=following-sibling::li[1]').getByRole('link', { name: 'View edits' }).nth(1).click()
  await page.waitForURL(room(three.id))
  await page.getByRole('region', { name: 'Versions' }).getByRole('button', { name: 'Light mode', exact: true }).waitFor()
  ok("each slide's version has View edits, which opens that slide's room")
  await page.getByRole('link', { name: '← All slides' }).click()
  await page.locator('[data-canvas]').waitFor()
  await verifyDirectEdit({ page, carouselId })
}

/**
 * Glendy never edits a slide in place: an ask for a frame makes a version of the slide with it, and the carousel stays
 * as it is until the creator asks Glendy to use it. That is one revision, which Undo takes back.
 */
async function verifyDirectEdit({ page, carouselId }: { page: Page; carouselId: string }) {
  const glendy = page.getByRole('complementary', { name: 'Glendy' })
  const composer = glendy.getByRole('textbox', { name: /^Message / })
  const row = () => d1Rows(`select revision, doc from carousel where id = '${carouselId}'`)[0]
  const thumbPhotos = () => page.locator('[data-slide="2"] [data-layer-box] img[data-slide-photo]').count()
  const layers = () => (JSON.parse(String(row().doc)) as CarouselDoc).slides[1].layers
  const look = (l: Layer | undefined) => JSON.stringify({ type: l?.type, x: l?.x, y: l?.y, w: l?.w, opacity: l?.opacity, zoom: l?.type === 'photo' ? l.crop.zoom : null })
  const before = Number(row().revision)
  const photosBefore = await thumbPhotos()

  await composer.fill('Put the frame at 2s on slide 2')
  await composer.press('Enter')
  await glendy.getByText('Made a version of slide 2 with the frame at 2s.').waitFor({ timeout: 30_000 })
  const made = d1Rows(
    `select t.name, t.status, t.slide from slide_take t join take_request r on r.id = t.request_id where r.ask_id = (select id from carousel_ask where carousel_id = '${carouselId}' order by rowid desc limit 1)`,
  )
  const version = made[0]?.slide ? (JSON.parse(String(made[0].slide)) as Slide).layers.at(-1) : undefined
  expectEqual(
    'an ask for a frame on a slide makes one ready version with the photo in front, full-bleed, zoomed and faded, and leaves the carousel as it is',
    `${made.length} ${made[0]?.name} ${made[0]?.status} ${look(version)} ${Number(row().revision) - before} ${layers().some((l) => l.type === 'photo' && l.opacity === 0.85)}`,
    `1 Frame at 2s ready {"type":"photo","x":0,"y":0,"w":1,"opacity":0.85,"zoom":1.5} 0 false`,
  )
  await glendy.getByText('Made a version of slide 2 with the frame at 2s.').scrollIntoViewIfNeeded()
  await shots(page, 'takes-direct-edit')

  await composer.fill('Use the new version on slide 2')
  await composer.press('Enter')
  await page.locator('[data-slide="2"] [data-cursor-layer]').waitFor({ timeout: 30_000 })
  expectEqual(
    "the version Glendy puts in draws in on the board as it lands, layer by layer by Glendy's cursor over the slide it replaces, and no other slide moves",
    `${await page.locator('[data-slide="2"] [data-old-version]').count()} ${await page.locator('[data-slide="1"] [data-cursor], [data-slide="3"] [data-cursor]').count()}`,
    '1 0',
  )
  await shots(page, 'takes-use-version-drawing')
  await glendy.getByText('Slide 2 now uses Frame at 2s.').waitFor({ timeout: 30_000 })
  await until('slide 2 is drawn in and shows as it is', async () => ((await page.locator('[data-slide="2"] [data-cursor]').count()) === 0 ? true : null), 15_000)
  await until('slide 2 shows the frame', async () => ((await thumbPhotos()) > photosBefore ? true : null))
  expectEqual('asked to use it, Glendy puts the version in the carousel as one revision', `${Number(row().revision) - before} ${look(layers().at(-1))}`, `1 {"type":"photo","x":0,"y":0,"w":1,"opacity":0.85,"zoom":1.5}`)
  await glendy.getByText('Slide 2 now uses Frame at 2s.').scrollIntoViewIfNeeded()
  // Esc clears the current layer then slide; PageDown twice brings slide 2 into view.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  for (const key of ['Escape', 'Escape', 'PageDown', 'PageDown']) await page.keyboard.press(key)
  await page.locator('[data-slide="2"] button[aria-current="true"]').waitFor()
  await shots(page, 'takes-use-version')
  await page.getByRole('button', { name: 'Undo' }).click()
  await until('Undo takes the version back out', async () => ((await thumbPhotos()) === photosBefore && Number(row().revision) === before + 2 ? true : null))
  expectEqual('one Undo puts the slide back as it was', layers().some((l) => l.type === 'photo' && l.opacity === 0.85), false)

  await verifyRestyle({ page, carouselId })
}

/** "What styles do I have?", then a restyle of every slide in one of them, as one revision one Undo takes back. */
async function verifyRestyle({ page, carouselId }: { page: Page; carouselId: string }) {
  const glendy = page.getByRole('complementary', { name: 'Glendy' })
  const chat = glendy.getByRole('list', { name: 'Your conversation with Glendy' })
  const composer = glendy.getByRole('textbox', { name: /^Message / })
  const row = () => d1Rows(`select revision, doc from carousel where id = '${carouselId}'`)[0]
  const slides = () => (JSON.parse(String(row().doc)) as Doc).slides
  const [{ brand: brandId, user: userId }] = d1Rows(`select c.brand_id as brand, c.created_by_user_id as user from carousel c where c.id = '${carouselId}'`)
  d1Rows(`insert into carousel_style (id, brand_id, created_by_user_id, title, instructions) values ('st_verifybold', '${brandId}', '${userId}', 'Verify bold', 'Black background, huge yellow type.') on conflict do nothing`)

  await composer.fill('what styles do I have?')
  await composer.press('Enter')
  await chat.getByText(/^you have .*Verify bold/).waitFor({ timeout: 30_000 })
  await shots(page, 'takes-styles-list')
  ok('"what styles do I have?" lists the creator\'s styles with list_styles')

  const before = slides()
  const revision = Number(row().revision)
  await fakeAi('/__fake/take-delay?ms=3000')
  await composer.fill('update the carousel to fit my Verify bold style')
  await composer.press('Enter')
  await chat.getByText('Slide 1 · 1 writing').waitFor({ timeout: 30_000 })
  await page.locator('[data-slide="1"] [data-cursor]').waitFor({ timeout: 30_000 })
  await shots(page, 'takes-restyle-writing')
  ok("a restyle shows each slide being written, in the chat and on the board under Glendy's cursor")
  await chat.getByText(`restyled all ${before.length} slides in Verify bold.`).waitFor({ timeout: 90_000 })
  await until('the restyled slides settle on the board', async () => ((await page.locator('[data-cursor], [data-old-version]').count()) === 0 ? true : null), 15_000)
  await fakeAi('/__fake/take-delay?ms=0')
  const ops = JSON.parse(String(d1Rows(`select ops from carousel_revision where carousel_id = '${carouselId}' and revision = ${revision + 1}`)[0].ops)) as { op: string; slideId: string }[]
  expectEqual(
    "every slide gets one version written with the style's instructions, and all of them land as one revision of slide.replace ops",
    `${Number(row().revision) - revision} ${ops.map((o) => `${o.op}:${o.slideId}`).join(',')} ${d1Rows(`select count(*) as n from slide_take where carousel_id = '${carouselId}' and direction like '%huge yellow type%'`)[0].n}`,
    `1 ${before.map((s) => `slide.replace:${s.id}`).join(',')} ${before.length}`,
  )
  await until('the editor shows the restyled slides', async () => ((await page.locator('[data-canvas]').first().innerText()).includes('Verify bold') ? true : null), 15_000)
  await shots(page, 'takes-restyle-done')
  await page.getByRole('button', { name: 'Undo' }).click()
  await until('one Undo takes the whole restyle back', () => (JSON.stringify(slides()) === JSON.stringify(before) ? true : null), 15_000)
  ok('one Undo puts every slide back as it was before the restyle')
}
