// Drives the hand-off of a posted video to the creator's own agent against a fresh local Worker (port 3160, VERIFY_PORT
// to change). First the browser: with no agent connected, Convert shows how
// to connect one and no prompt; once a grant lands, a style and Copy prompt on /posts and /carousels/new must start
// nothing. Create from scratch on /carousels and the calendar's + menu do the same with a prompt for create_carousel,
// which carries the calendar's day. Then it plays the agent: it runs the copied prompt's
// convert_post over MCP, opens the url that answers, and builds slides while the open board follows. Docker must run
// (the ffmpeg container). The fakes listen on the port + 1 to 4. Screenshots, the prompt and a recording: VERIFY_MEDIA.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright-core'

const PORT = process.env.VERIFY_PORT ?? '3160'
process.env.FAKE_PORT_BASE ??= PORT
const { FAKE_APIFY_PORT, startFakeApify } = await import('./fake-apify.ts')
const { FAKE_META_PORT } = await import('./fake-meta.ts')
const { FAKE_TIKTOK_PORT } = await import('./fake-tiktok.ts')
const { checksPassed, codeSentTo, d1Rows, expectEqual, failureShot, hydrated, ok, pickOption, section, submitWhenTurnstileReady, until } = await import('./verify-harness.ts')
const { installFakeDevVarsForVerify } = await import('./verify-fake-dev-vars.ts')
const { startMcpWorker } = await import('./verify-mcp-worker.ts')

const OUT = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `handoff-${Date.now()}`)
mkdirSync(OUT, { recursive: true })
const BASE = `http://localhost:${PORT}`
installFakeDevVarsForVerify(BASE)
// Every fake origin, or startMcpWorker takes the file for a real one and writes it again.
const [tiktok, meta, apify] = [FAKE_TIKTOK_PORT, FAKE_META_PORT, FAKE_APIFY_PORT].map((port) => `http://localhost:${port}`)
const vars = { TIKTOK_AUTH_ORIGIN: tiktok, TIKTOK_API_ORIGIN: tiktok, META_AUTH_ORIGIN: meta, META_GRAPH_ORIGIN: meta, APIFY_API_ORIGIN: apify }
writeFileSync('.dev.vars', Object.entries(vars).reduce((s, [k, v]) => s.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`), readFileSync('.dev.vars', 'utf8')), { mode: 0o600 })
const fakeApify = await startFakeApify()
const w = await startMcpWorker(PORT, 'vh')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let page: Page | undefined

/** Everything a conversion leaves behind: its row, a board, and the post's processing. */
const started = () =>
  JSON.stringify(d1Rows(`SELECT (SELECT count(*) FROM video_conversion) AS conversions, (SELECT count(*) FROM carousel) AS carousels, (SELECT count(*) FROM post WHERE process_status IS NOT NULL) AS processing`)[0])
const NOTHING = JSON.stringify({ conversions: 0, carousels: 0, processing: 0 })
const promptCall = (prompt: string) => JSON.parse(/convert_post (\{.*?\})/.exec(prompt)?.[1] ?? 'null') as { brandId: string; postId: string; requestId: string }

try {
  const now = Date.now()
  d1Rows(`INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('vh_u1', 'Dana', 'creator', 1)`)
  d1Rows(`INSERT INTO social_account (id, platform, platform_account_id, handle, last_synced_at) VALUES ('vh_tt', 'tiktok', 'union-dana', 'dana.kim', ${now})`)
  d1Rows(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES ('vh_c', 'vh_b1', 'vh_tt', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'vh_u1', 0)`)
  d1Rows(`INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, duration_ms, caption, posted_at) VALUES
    ('vh_video', 'tiktok', 'vh_tt', '1', 'https://www.tiktok.com/@dana.kim/video/1', 'video', 17000, 'Why your carousel needs one idea', ${now - 1000}),
    ('vh_slides', 'tiktok', 'vh_tt', '2', 'https://www.tiktok.com/@dana.kim/photo/2', 'carousel', NULL, 'Three slides already', ${now - 2000})`)
  // A client with no tab of its own: any live grant must unlock the prompt.
  d1Rows(`UPDATE mcp_oauth_client SET name = 'Some other agent' WHERE id = 'vh_client'`)
  const styleId = crypto.randomUUID()
  await w.call('create_style', { id: styleId, brandId: 'vh_b1', title: 'Bold notes', instructions: 'Big sans headlines on a dark background, one blue accent.' })

  const viewport = { width: 1280, height: 900 }
  const guest = await browser.newContext({ viewport })
  guest.setDefaultTimeout(15_000)
  page = await guest.newPage()
  await page.goto(`${BASE}/login`)
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Email me a login code instead' }).click()
  await page.getByLabel('Email').fill('vh-1@example.com')
  const since = w.log().length
  await submitWhenTurnstileReady(page, 'Email me a code')
  await page.getByLabel('Code').fill(await codeSentTo(w.log, 'vh-1@example.com', since))
  await page.getByRole('button', { name: 'Log in', exact: true }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))

  const context = await browser.newContext({ viewport, storageState: await guest.storageState(), recordVideo: { dir: OUT, size: viewport }, permissions: ['clipboard-read', 'clipboard-write'] })
  await guest.close()
  context.setDefaultTimeout(15_000)
  page = await context.newPage()
  // The server functions the page calls, by name, from the id in each URL.
  const calls: string[] = []
  page.on('request', (r) => {
    const id = /\/_serverFn\/([\w-]+)/.exec(r.url())?.[1]
    if (id) calls.push(String((JSON.parse(Buffer.from(id, 'base64url').toString()) as { export: string }).export).replace(/_createServerFn_handler$/, ''))
  })
  const copied = () => page!.evaluate(() => navigator.clipboard.readText())

  section('The creator, on /posts')
  d1Rows(`UPDATE mcp_oauth_grant SET revoked_at = ${now} WHERE user_id = 'vh_u1'`)
  await page.goto(`${BASE}/posts`)
  await hydrated(page, 'main button')
  calls.length = 0
  await page.getByRole('button', { name: 'Convert to carousel' }).and(page.locator(':enabled')).click()
  const sheet = page.getByRole('dialog', { name: 'Why your carousel needs one idea' })
  await sheet.getByText('Connect glendy to your AI app to get the prompt').waitFor()
  await sheet.getByText('Waiting for your agent to connect…').waitFor()
  const locked = async () => (await sheet.getByRole('combobox', { name: 'Style' }).count()) === 0 && !(await sheet.textContent())!.includes('convert_post')
  expectEqual('with no agent connected, the sheet shows how to connect and no carousel prompt', await locked(), true)
  await page.screenshot({ path: join(OUT, '1-no-agent-connected.png') })
  await sheet.getByText('Paste this prompt into your AI agent').waitFor()
  // Past one poll, with the grant still revoked.
  await page.waitForTimeout(4000)
  expectEqual('it stays locked while no agent connects', await locked(), true)
  d1Rows(`UPDATE mcp_oauth_grant SET revoked_at = NULL WHERE user_id = 'vh_u1'`)
  await page.waitForTimeout(4000)
  expectEqual('a sign-in alone keeps it locked', await locked(), true)
  await w.call('verify_connection', {})
  await sheet.getByRole('combobox', { name: 'Style' }).waitFor()
  ok('any agent that calls verify_connection unlocks the prompt, without a reload')
  await pickOption(sheet, 'Style', 'Bold notes')
  await sheet.getByText('in my style “Bold notes”').waitFor()
  await sheet.getByRole('button', { name: 'Copy prompt' }).click()
  const prompt = await copied()
  writeFileSync(join(OUT, 'prompt.txt'), prompt)
  await sheet.getByRole('button', { name: 'Copied' }).waitFor()
  await sheet.getByRole('button', { name: 'Show all' }).click()
  expectEqual('the whole prompt fits the card without cutting a line', await sheet.locator('pre').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  expectEqual('the sheet has no link into an AI app', await sheet.getByRole('link').count(), 0)
  await page.screenshot({ path: join(OUT, '2-prompt-on-posts.png') })
  // Longer than the sheet's 3 second poll, so a late call would show.
  await page.waitForTimeout(4000)
  console.log(`  server functions called: ${[...new Set(calls)].join(', ')}`)
  expectEqual('Convert, connecting, a style and Copy prompt read styles and connected agents, and nothing else', [...new Set(calls)].sort().join(), 'fetchConnectedAgents,fetchStyles')
  expectEqual('D1 has no conversion, no carousel and no processed post', started(), NOTHING)

  section('The creator, on /carousels/new')
  await page.goto(`${BASE}/carousels/new?post=vh_video`)
  await hydrated(page, 'aside button')
  calls.length = 0
  await page.getByRole('button', { name: 'Convert to carousel' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Copy prompt' }).click()
  expectEqual('it copies a prompt for the same post and another board', JSON.stringify([promptCall(await copied()).postId, promptCall(await copied()).requestId !== promptCall(prompt).requestId]), '["vh_video",true]')
  expectEqual('it starts nothing either', JSON.stringify([calls.some((c) => /conver|carousel/i.test(c)), started()]), JSON.stringify([false, NOTHING]))

  section('The creator, from scratch and from the calendar')
  const scratch = page.getByRole('dialog', { name: 'Create from scratch' })
  const scratchCall = (text: string) => JSON.parse(/create_carousel (\{.*?\})/.exec(text)?.[1] ?? 'null') as { brandId: string; requestId: string; aspect: string; plannedDay?: string }
  await page.goto(`${BASE}/carousels`)
  await hydrated(page, 'main button')
  calls.length = 0
  await page.getByRole('button', { name: 'Create from scratch' }).first().click()
  await pickOption(scratch, 'Style', 'Bold notes')
  await scratch.getByText('in my style “Bold notes”').waitFor()
  await scratch.getByRole('combobox', { name: /^Slide shape/ }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(OUT, 'scratch-sizes.png') })
  // Playwright scrolls to what it clicks, so ask before it does.
  const cutOff = await scratch.getByRole('option', { name: 'Custom size…' }).evaluate((o) => o.getBoundingClientRect().bottom - o.closest('dialog')!.getBoundingClientRect().bottom)
  expectEqual('the open list shows Custom size… without scrolling', cutOff <= 1, true)
  await scratch.getByRole('option', { name: 'Custom size…' }).click()
  const custom = page.getByRole('dialog', { name: 'Custom size' })
  await custom.getByLabel('Width (px)').fill('100')
  await custom.getByRole('button', { name: 'Use this size' }).click()
  await custom.getByText('Use whole numbers from 320 to 2160').waitFor()
  await custom.getByLabel('Width (px)').fill('1200')
  await custom.getByLabel('Height (px)').fill('1500')
  await custom.getByText('Not accepted by TikTok.').waitFor()
  await page.screenshot({ path: join(OUT, 'scratch-custom-size.png') })
  await custom.getByRole('button', { name: 'Use this size' }).click()
  await custom.waitFor({ state: 'detached' })
  await scratch.getByRole('button', { name: 'Copy prompt' }).click()
  await scratch.getByRole('button', { name: 'Copied' }).waitFor()
  const fromScratch = await copied()
  writeFileSync(join(OUT, 'scratch-prompt.txt'), fromScratch)
  await page.screenshot({ path: join(OUT, 'scratch-on-carousels.png') })
  expectEqual('it names the custom size', scratchCall(fromScratch).aspect, '1200x1500')
  expectEqual('Create from scratch copies a prompt for this brand, with no day', JSON.stringify([scratchCall(fromScratch).brandId, fromScratch.includes('schedule_post')]), '["vh_b1",false]')
  expectEqual('it stays on /carousels', new URL(page.url()).pathname, '/carousels')

  const menu = page.locator('[popover]:popover-open')
  const days = await page.evaluate(() => {
    const now = new Date()
    return [0, 1].map((n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n)).map((d) => ({
      cell: new Intl.DateTimeFormat('en', { weekday: 'long', month: 'short', day: 'numeric' }).format(d),
      short: new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(d),
      long: new Intl.DateTimeFormat('en-US', { dateStyle: 'full' }).format(d),
      date: [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((v) => String(v).padStart(2, '0')).join('-'),
    }))
  })
  await page.goto(`${BASE}/calendar`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: '+ New', exact: true }).first().click()
  await menu.getByRole('link', { name: 'Convert a video' }).waitFor()
  await page.screenshot({ path: join(OUT, 'calendar-new.png') })
  // From one open menu straight to a day's +.
  const plus = page.getByRole('region', { name: days[1].cell }).getByRole('button', { name: 'New on this day' })
  await plus.click()
  await menu.getByText(days[1].short).waitFor()
  await page.waitForTimeout(300)
  expectEqual("a day's + opens its menu while another is open", JSON.stringify([await menu.count(), await menu.getByRole('button').or(menu.getByRole('link')).allTextContents()]), JSON.stringify([1, ['New post', 'Create from scratch', 'Convert a video']]))
  await page.screenshot({ path: join(OUT, 'calendar-day-menu.png') })
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  expectEqual("Escape closes it and the focus is back on the day's +", await plus.evaluate((el) => el === document.activeElement), true)
  await plus.click()
  await menu.getByRole('button', { name: 'Create from scratch' }).click()
  await scratch.getByRole('button', { name: 'Copy prompt' }).click()
  await scratch.getByRole('button', { name: 'Copied' }).waitFor()
  await scratch.getByRole('button', { name: 'Show all' }).click()
  await page.screenshot({ path: join(OUT, 'calendar-scratch.png') })
  const forTomorrow = scratchCall(await copied())
  expectEqual("the calendar's prompt names the day, and is for another board", JSON.stringify([(await copied()).includes(`for ${days[1].long}, and plannedDay`), forTomorrow.plannedDay === days[1].date, forTomorrow.requestId !== scratchCall(fromScratch).requestId]), '[true,true,true]')
  await page.keyboard.press('Escape')
  await plus.click()
  await menu.getByRole('button', { name: 'New post' }).click()
  await page.getByRole('dialog').getByRole('heading', { name: 'New post' }).waitFor()
  ok('New post in the menu opens the composer')
  await page.goto(`${BASE}/calendar`)
  await hydrated(page, 'main button')
  await plus.click()
  await menu.getByRole('link', { name: 'Convert a video' }).click()
  await page.getByText(`Planned for ${days[1].short}`).waitFor()
  await page.getByRole('button', { name: /Why your carousel needs one idea/ }).click()
  await page.waitForURL((url) => url.searchParams.has('post'))
  await page.screenshot({ path: join(OUT, 'calendar-convert.png') })
  await page.getByRole('button', { name: 'Convert to carousel' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Copy prompt' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Copied' }).waitFor()
  expectEqual('Convert a video keeps the day through picking a video, into its prompt', JSON.stringify([new URL(page.url()).searchParams.get('day'), promptCall(await copied()).postId, (await copied()).includes(`"plannedDay":"${days[1].date}"`)]), JSON.stringify([days[1].date, 'vh_video', true]))
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`${BASE}/calendar`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: '+ New', exact: true }).last().click()
  await menu.getByText(days[0].short).waitFor()
  await page.screenshot({ path: join(OUT, 'calendar-phone-390.png') })
  await page.goto(`${BASE}/calendar?date=${days[1].date}`)
  await hydrated(page, 'main button')
  await page.getByRole('tab', { name: days[1].cell }).click()
  await page.screenshot({ path: join(OUT, 'calendar-phone-day-390.png') })
  await page.getByRole('button', { name: `+ New on ${days[1].short}` }).click()
  await menu.getByText(days[1].short).waitFor()
  ok("a phone's day opens the same menu, today and a later day")
  await page.setViewportSize(viewport)
  expectEqual('none of it starts anything', JSON.stringify([calls.filter((c) => /start|create|convertPost/i.test(c)), started()]), JSON.stringify([[], NOTHING]))

  section('The agent, with the prompt')
  const args = promptCall(prompt)
  // The creator left the sheet open on /posts to go to their agent.
  const left = await context.newPage()
  await left.goto(`${BASE}/posts`)
  await hydrated(left, 'main button')
  const convertOn = (p: Page) => p.getByRole('button', { name: 'Convert to carousel' }).and(p.locator(':enabled')).click()
  await convertOn(left)
  await left.getByRole('button', { name: 'Copy prompt' }).waitFor()
  const { isError, images: _images, ...board } = await w.call('convert_post', args)
  writeFileSync(join(OUT, 'convert_post.json'), JSON.stringify({ arguments: args, result: board }, null, 2))
  expectEqual('convert_post answers with the board, its url and the video still to be prepared', JSON.stringify([isError, board.carouselId, board.url, board.videoStatus]), JSON.stringify([false, args.requestId, `${BASE}/carousels/${String(board.conversionId)}/${args.requestId}`, 'queued']))
  await left.keyboard.press('Escape')
  const made = (p: Page) => p.getByRole('dialog', { name: 'Convert to carousel' }).getByRole('region', { name: 'From this video' }).getByRole('link')
  await until('Convert to list the new carousel', async () => {
    await convertOn(left)
    // The posts reload when the sheet closes; until then Convert opens the sheet again.
    if (await made(left).first().waitFor({ timeout: 2000 }).then(() => true, () => false)) return true
    await left.keyboard.press('Escape')
    return null
  }, 20_000)
  ok("back on /posts, Convert lists the agent's carousel without a page reload")
  await left.close()
  await page.goto(String(board.url))
  await page.getByRole('button', { name: 'Share' }).waitFor()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: join(OUT, '3-board-at-once.png') })
  ok('the url opens the blank board')
  const again = await w.call('convert_post', args)
  expectEqual('a repeated call returns the same board and makes nothing more', JSON.stringify([again.url, d1Rows('SELECT count(*) AS n FROM carousel')[0].n, d1Rows('SELECT count(*) AS n FROM video_conversion')[0].n]), JSON.stringify([board.url, 1, 1]))
  expectEqual("another user can't convert the post", (await w.call('convert_post', args, 2)).error, 'not_found')
  expectEqual('a post that is a carousel is refused', (await w.call('convert_post', { ...args, postId: 'vh_slides' })).error, 'already_carousel')

  const carouselId = args.requestId
  const ready = await until('the video to be ready', async () => {
    const c = await w.call('get_carousel', { carouselId })
    if (c.videoStatus === 'failed') throw new Error(`the video failed: ${String(c.videoErrorCode)}`)
    return c.videoStatus === 'ready' ? c : null
  }, 180_000)
  const transcript = await w.call('get_transcript', { videoId: ready.videoId })
  expectEqual('get_carousel says the video is ready, and get_transcript has its words', transcript.isError === false && JSON.stringify(transcript).length > 200, true)
  await page.getByRole('button', { name: 'Original post' }).waitFor()
  ok('the open board gets the video too, without a reload')
  const text = (words: string, y: number, size: number, color: string) => ({ type: 'text', text: words, x: 0.08, y, w: 0.84, rotation: 0, opacity: 1, background: null, font: 'Inter', size, weight: 800, color, align: 'left', outline: null })
  const slides = [['Why your carousel', 'needs one idea'], ['One idea a slide', 'Few words, big type'], ['Save this', 'for your next post']]
  const frames = await w.call('create_frame', { carouselId, batchId: crypto.randomUUID(), frames: slides.map(([a, b]) => ({ background: '#18181b', layers: [text(a, 0.3, 0.11, '#ffffff'), text(b, 0.6, 0.07, '#548cff')] })) })
  const frameIds = frames.frameIds as string[]
  await page.getByText('Few words, big type').first().waitFor()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: join(OUT, '4-frames-land-live.png') })
  ok('the open board shows the new frames without a reload')
  const [empty] = ready.slots as string[]
  await w.call('update_carousel', { carouselId, batchId: crypto.randomUUID(), ops: [...frameIds.map((slideId, toIndex) => ({ op: 'slide.link', slideId, toIndex, swap: false })), { op: 'slide.remove', slideId: empty }] })
  const final = await w.call('get_carousel', { carouselId })
  expectEqual('the Final Carousel holds the three slides, in order', JSON.stringify(final.slots), JSON.stringify(frameIds))
  await page.waitForTimeout(2500)
  await page.screenshot({ path: join(OUT, '5-final-carousel.png') })
  expectEqual('the video has that one carousel', JSON.stringify(d1Rows('SELECT status, count(*) AS n FROM carousel GROUP BY status')), '[{"status":"draft","n":1}]')

  section('The agent, with the from-scratch prompt')
  const blank = scratchCall(fromScratch)
  const createdOnce = await w.call('create_carousel', blank)
  const scratchBoard = await w.call('get_carousel', { carouselId: blank.requestId })
  expectEqual('create_carousel takes the prompt\'s arguments, and get_carousel gives the board\'s url, its custom size and one empty slide', JSON.stringify([createdOnce.isError, scratchBoard.aspect, String(scratchBoard.url).startsWith(`${BASE}/carousels/`), (scratchBoard.slots as string[]).length]), '[false,"1200x1500",true,1]')
  await w.call('create_carousel', blank)
  expectEqual('a second paste makes nothing more', d1Rows(`SELECT count(*) AS n FROM carousel`)[0].n, 2)
  await page.goto(String(scratchBoard.url))
  await page.getByRole('button', { name: 'Share' }).waitFor()
  ok('the url opens the board')
  await w.call('delete_carousel', { carouselId: blank.requestId })

  section('The day it was planned for')
  await page.goto(`${BASE}/calendar`)
  await hydrated(page, 'main button')
  await w.call('create_carousel', { ...forTomorrow, title: 'Five hooks that work' })
  // The creator comes back from their agent's window.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  const planned = page.getByRole('region', { name: days[1].cell }).getByRole('link', { name: /Five hooks that work.*Planned/ })
  await planned.waitFor()
  ok('the calendar shows the carousel as Planned on its day when the creator comes back')
  await page.screenshot({ path: join(OUT, 'planned-month.png') })
  await page.goto(`${BASE}/calendar?range=week&date=${days[1].date}`)
  await planned.waitFor()
  await page.screenshot({ path: join(OUT, 'planned-week.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('tab', { name: days[1].cell }).click()
  await page.getByRole('main').getByRole('listitem').getByRole('link', { name: /Five hooks that work/ }).waitFor()
  await page.screenshot({ path: join(OUT, 'planned-phone-390.png') })
  await page.getByRole('listitem').getByRole('link', { name: /Five hooks that work/ }).click()
  const plannedFor = page.getByRole('link', { name: `Planned for ${days[1].short}` })
  await plannedFor.waitFor()
  await page.waitForTimeout(800)
  await page.screenshot({ path: join(OUT, 'planned-board-390.png') })
  await page.setViewportSize(viewport)
  await page.waitForTimeout(800)
  await page.screenshot({ path: join(OUT, 'planned-board.png') })
  ok('the card opens the board, which says the day')
  // An account that may post, or Share has nothing to schedule.
  d1Rows(`INSERT INTO social_account (id, platform, platform_account_id, handle, last_synced_at) VALUES ('vh_ig', 'instagram', 'ig-dana', 'dana.studio', ${now})`)
  d1Rows(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES ('vh_c2', 'vh_b1', 'vh_ig', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'vh_u1', 0)`)
  await page.getByRole('button', { name: 'Share' }).click()
  await page.locator('#post-schedule-at').waitFor()
  expectEqual('Share opens on Post, scheduled for 9:00 that day', await page.locator('#post-schedule-at').inputValue(), `${days[1].date}T09:00`)
  await page.screenshot({ path: join(OUT, 'planned-share.png') })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Remove from calendar' }).click()
  await plannedFor.waitFor({ state: 'detached' })
  expectEqual('Remove from calendar keeps the carousel and clears its day', JSON.stringify(d1Rows(`SELECT planned_day AS day FROM carousel WHERE id = '${forTomorrow.requestId}'`)), '[{"day":null}]')
  const moved = await w.call('set_planned_day', { carouselId: forTomorrow.requestId, day: days[0].date })
  const list = (await w.call('list_carousels', { planned: { from: days[0].date, to: days[0].date } })) as unknown as { carousels: { id: string }[] }
  expectEqual('an agent can plan it again, and list what is planned', JSON.stringify([moved.isError, list.carousels.map((c) => c.id)]), JSON.stringify([false, [forTomorrow.requestId]]))
  await w.call('set_planned_day', { carouselId: forTomorrow.requestId, day: days[1].date })
  await page.reload()
  await hydrated(page, 'header button')
  await plannedFor.waitFor()
  await w.call('set_planned_day', { carouselId: forTomorrow.requestId, day: null })
  await page.getByRole('button', { name: 'Share' }).click()
  await page.getByRole('tab', { name: 'Download', selected: true }).waitFor()
  await plannedFor.waitFor({ state: 'detached' })
  ok('when the agent changes the plan while the board is open, Share does not offer the old day')
  await w.call('set_planned_day', { carouselId: forTomorrow.requestId, day: days[1].date })
  await page.reload()
  await hydrated(page, 'header button')
  await plannedFor.waitFor()
  await page.getByRole('button', { name: 'Share' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Schedule for Instagram' }).click()
  await page.getByRole('link', { name: 'See it in your calendar' }).click()
  await page.waitForURL((url) => url.pathname === '/calendar' && url.searchParams.get('date') === days[1].date)
  const tomorrow = page.getByRole('region', { name: days[1].cell })
  await tomorrow.getByRole('img', { name: 'Scheduled' }).waitFor()
  expectEqual("scheduling it puts the post on that day in the plan's place", await tomorrow.getByRole('link').count(), 0)
  await page.screenshot({ path: join(OUT, 'planned-scheduled.png') })
  expectEqual('a scheduled carousel can not be planned', (await w.call('set_planned_day', { carouselId: forTomorrow.requestId, day: days[0].date })).error, 'already_posted')
  d1Rows(`DELETE FROM publish_post WHERE brand_id = 'vh_b1'`)
  await w.call('delete_carousel', { carouselId: forTomorrow.requestId })

  section('Afterwards')
  await page.goto(`${BASE}/posts`)
  await hydrated(page, 'main button')
  await convertOn(page)
  await page.getByRole('button', { name: 'Create a new carousel' }).click()
  await page.getByRole('button', { name: 'Copy prompt' }).click()
  expectEqual('Create a new carousel gives a prompt for another board', promptCall(await copied()).requestId !== args.requestId, true)
  await page.keyboard.press('Escape')
  await convertOn(page)
  await made(page).first().click()
  await page.waitForURL(String(board.url))
  ok('Convert on /posts lists the carousel, which opens the board')
  const second = await w.call('convert_post', { ...args, requestId: crypto.randomUUID() })
  expectEqual('a new hand-off of the same video gets its own board, with the video ready at once', JSON.stringify([second.conversionId === board.conversionId, second.carouselId !== board.carouselId, second.videoStatus]), '[true,true,"ready"]')

  await context.close()
  const recording = await page.video()?.path()
  if (recording) renameSync(recording, join(OUT, 'handoff.webm'))
  console.log(`\nALL PASS: ${checksPassed()} checks. Screenshots, prompt and recording in ${OUT}`)
} catch (error) {
  await failureShot(page)
  writeFileSync(join(OUT, 'server.log'), w.log())
  console.error(`FAIL ${String(error)}\nserver log: ${join(OUT, 'server.log')}`)
  process.exitCode = 1
} finally {
  await browser.close()
  w.stop()
  fakeApify.close()
}
process.exit()
