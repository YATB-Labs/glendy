// Drives video projects (/videos) in installed Chrome as a new user: copy New video's prompt, start the video with it as the agent, upload files of any type, open each full
// screen, download and delete one, upload two drafts, switch versions, use the player and its wide view, and comment on a moment. Then the same user with the video-editing flag
// off. With an output dir it saves screenshots and a recording as mp4 and GIF.
// Usage: `npm run verify:videos [-- <out-dir>]` starts its own `vite dev` on port 3189 (VERIFY_PORT) on a fresh state and
// the fake .dev.vars. Needs ffmpeg, which makes the footage.
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { checksPassed, d1Rows, expectEqual, failureShot, hydrated, ok, r2Keys, r2Object, section, signInAgent, signUpAndOnboard, until } from './verify-harness.ts'
import { misread, unmirrored } from './verify-mirror.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3189'}`
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
if (await fetch(BASE).then(() => true, () => false)) throw new Error(`${BASE} already answers: pass a free VERIFY_PORT`)
process.env.VERIFY_STATE ??= freshState(Date.now())

const media = mkdtempSync(join(tmpdir(), 'glendy-videos-'))
const ffmpeg = (...args: string[]) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args])
/** Six seconds of a moving test picture: smptebars and testsrc2 tell the two cuts apart in a screenshot. */
const cut = (name: string, source: string) => {
  ffmpeg('-f', 'lavfi', '-i', `${source}=s=1280x720:r=24:d=6`, '-f', 'lavfi', '-i', 'sine=f=330:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-g', '24', '-c:a', 'aac', '-movflags', '+faststart', join(media, name))
  return join(media, name)
}
const v1 = cut('launch-cut-1.mp4', 'smptebars')
const v2 = cut('launch-cut-2.mp4', 'testsrc2')
ffmpeg('-f', 'lavfi', '-i', 'sine=f=440:d=3', join(media, 'voiceover.wav'))
const project = join(media, 'launch-day.prproj')
writeFileSync(project, randomBytes(26 * 1024 ** 2)) // Over PART_BYTES, so it goes up in two parts.
const captions = join(media, 'captions.srt')
writeFileSync(captions, '1\n00:00:00,000 --> 00:00:02,000\nIt’s launch day.\n')
/** One page with a line of text, its offsets counted so that a strict reader takes it. */
const brief = join(media, 'brief.pdf')
const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', '<</Length 48>>stream\nBT /F1 36 Tf 72 700 Td (Launch day brief) Tj ET \nendstream', '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
let pdf = '%PDF-1.4\n'
const offsets = objects.map((object, i) => {
  const at = pdf.length
  pdf += `${i + 1} 0 obj${object}endobj\n`
  return at
})
writeFileSync(brief, `${pdf}xref\n0 6\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${pdf.length}\n%%EOF`)
const FILES = [v1, join(media, 'voiceover.wav'), 'public/brand/glendy-1024.png', project, captions, brief]

let log = ''
let server: ReturnType<typeof spawn> | undefined
async function start() {
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1' } })
  for (const stream of [server.stdout!, server.stderr!]) stream.on('data', (d: Buffer) => (log += d.toString()))
  await until('the local Worker', () => fetch(`${BASE}/login`).then((r) => (r.ok ? true : null), () => null), 90_000)
}
async function stop() {
  if (!server?.pid) return
  const gone = new Promise((resolve) => server!.once('exit', resolve))
  process.kill(-server.pid, 'SIGTERM')
  await gone
  server = undefined
  await until('the port to be free', () => fetch(BASE).then(() => null, () => true))
}

const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true })
}
/** The window as it is: a full-page shot changes its size, and what is full screen with it. */
const shotView = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: `${OUT}/${name}.png` })
}
// Lets the recording show each state; a plain run doesn't wait.
const linger = (page: Page, ms = 900) => (OUT ? page.waitForTimeout(ms) : Promise.resolve())

const browser = await chromium.launch({ channel: 'chrome', headless: true })
let page: Page | undefined
try {
  installFakeDevVarsForVerify(BASE)
  const off = readFileSync('.dev.vars', 'utf8')
  appendFileSync('.dev.vars', '\nVIDEO_EDITING_ENABLED=true\n')
  await start()
  const setup = await browser.newContext({ locale: 'en-US' })
  await signUpAndOnboard(await setup.newPage(), BASE, () => log, 'Video Check')
  const storageState = await setup.storageState()
  await setup.close()

  const viewport = { width: 1280, height: 800 }
  const context = await browser.newContext({ viewport, locale: 'en-US', storageState, permissions: ['clipboard-read', 'clipboard-write'], ...(OUT ? { recordVideo: { dir: `${OUT}/raw`, size: viewport } } : {}) })
  page = await context.newPage()
  page.setDefaultTimeout(15_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))

  section('A new video')
  await page.goto(`${BASE}/calendar`)
  await hydrated(page, 'aside nav a')
  await page.locator('aside').getByRole('link', { name: 'Videos', exact: true }).click()
  await page.getByRole('heading', { name: 'No videos yet' }).waitFor()
  ok('Videos in the sidebar opens the empty page')
  await linger(page)
  await shot(page, '1-empty')
  d1Rows(`update mcp_oauth_grant set revoked_at = ${Date.now()}`)
  await page.getByRole('button', { name: 'New video' }).click()
  const handoff = page.getByRole('dialog', { name: 'New video' })
  await handoff.getByText('Connect glendy to your AI app to get the prompt').waitFor()
  expectEqual('with no agent connected, New video shows how to connect one, and no video prompt', (await handoff.textContent())!.includes('Make a new video'), false)
  await linger(page)
  await shotView(page, '1a-no-agent')
  d1Rows('update mcp_oauth_grant set revoked_at = null')
  await handoff.getByText('Make a new video with me').waitFor()
  ok('once one is connected, the prompt shows without a reload')
  await linger(page)
  await shotView(page, '1b-prompt')
  await handoff.getByRole('button', { name: 'Show all' }).click()
  await handoff.getByRole('button', { name: 'Copy prompt' }).click()
  await handoff.getByRole('button', { name: 'Copied' }).waitFor()
  await linger(page)
  await shotView(page, '1c-copied')
  const prompt = await page.evaluate(() => navigator.clipboard.readText())
  if (OUT) writeFileSync(`${OUT}/prompt.txt`, prompt)
  expectEqual('New video and Copy prompt make no video', d1Rows('select id from video').length, 0)
  // The agent runs the copied prompt's create_video, twice, as a second paste would.
  const agent = await signInAgent(page, BASE)
  const args = JSON.parse(/create_video (\{.*?\})/.exec(prompt)![1]) as { brandId: string; requestId: string }
  const launch = { ...args, title: 'Launch day vlog' }
  await agent('create_video', launch)
  const { video } = (await agent('create_video', launch)) as { video: { id: string; url: string } }
  const videoId = video.id
  expectEqual('the prompt’s create_video makes one video, however often it is pasted', JSON.stringify(d1Rows('select id, brand_id from video')), JSON.stringify([{ id: args.requestId, brand_id: args.brandId }]))
  await page.goto(video.url)
  await hydrated(page, 'main button')
  await page.getByRole('heading', { level: 1, name: 'Launch day vlog' }).waitFor()
  await page.getByRole('button', { name: 'Rename or edit description' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit video' })
  expectEqual('the pencil next to the title opens with the title', await edit.getByLabel('Title').inputValue(), 'Launch day vlog')
  await edit.getByLabel('Description (optional)').fill('Two minutes, vertical later. Behind the scenes of the launch.')
  await edit.getByRole('button', { name: 'Save' }).click()
  await edit.waitFor({ state: 'detached' })
  await page.getByRole('main').getByText('Two minutes, vertical later.').waitFor()
  ok('and saves a description')
  expectEqual('the video is saved with a slug', JSON.stringify(d1Rows(`select slug, status from video where id = '${videoId}'`)), JSON.stringify([{ slug: 'launch-day-vlog', status: 'active' }]))
  await linger(page)
  await shot(page, '2-new-video')

  section('Project files')
  await page.getByLabel('Upload files').setInputFiles(FILES)
  const open = (name: string) => page!.getByRole('button', { name: `Open ${name}`, exact: true })
  await until('all six files to be ready', async () => ((await page!.getByRole('button', { name: /^Open / }).count()) === 6 ? true : null), 60_000)
  await linger(page)
  const assets = d1Rows(`select file_name as name, kind, status, object_key as key, duration_ms as ms, width from video_asset where video_id = '${videoId}'`)
  const saved = (path: string) => assets.find((a) => path.endsWith(String(a.name)))!
  expectEqual('each file is sorted by its type', FILES.map((f) => saved(f).kind).join(), 'raw_footage,audio,image,other,other,document')
  expectEqual('the footage, audio and picture say their length or width', FILES.map((f) => [saved(f).ms !== null, saved(f).width].join(':')).join(), 'true:1280,true:,false:1024,false:,false:,false:')
  for (const f of FILES) expectEqual(`${saved(f).name} is in R2 byte for byte`, Buffer.compare(r2Object(String(saved(f).key)), readFileSync(f)), 0)

  await until('a frame of the footage', () => open('launch-cut-1.mp4').locator('img').evaluate((i: HTMLImageElement) => (i.naturalWidth === 1080 ? true : null)).catch(() => null))
  expectEqual('the footage and the picture show themselves in the list, and the rest an icon', await page.locator('main li img').count(), 2)
  await linger(page)
  await shot(page, '3-files')

  const viewer = (name: string) => page!.getByRole('dialog', { name, exact: true })
  await open('launch-cut-1.mp4').click()
  await until('the footage to load', () => viewer('launch-cut-1.mp4').locator('video').evaluate((v: HTMLVideoElement) => (v.readyState > 0 && v.duration > 5 ? true : null)))
  await viewer('launch-cut-1.mp4').getByRole('button', { name: 'Play', exact: true }).click()
  await until('it to play', () => viewer('launch-cut-1.mp4').locator('video').evaluate((v: HTMLVideoElement) => (v.currentTime > 0.2 ? true : null)))
  const box0 = (await viewer('launch-cut-1.mp4').boundingBox())!
  expectEqual('a video opens over the whole window and plays', `${box0.width}x${box0.height}`, '1280x800')
  await linger(page)
  await shotView(page, '4-viewer-video')
  // The buttons at the bottom go straight to a file; the arrow keys go to the next one.
  const go = (name: string) => page!.locator('dialog[open]').getByRole('button', { name, exact: true }).click()
  await go('glendy-1024.png')
  const picture = viewer('glendy-1024.png').getByRole('img', { name: 'glendy-1024.png' })
  await until('the picture to load', () => picture.evaluate((i: HTMLImageElement) => (i.naturalWidth === 1024 ? true : null)))
  const fitted = (await picture.boundingBox())!.width
  await page.mouse.click(640, 400)
  await until('the click to zoom', async () => ((await picture.boundingBox())!.width > fitted * 2.4 ? true : null))
  ok('a picture zooms to a click')
  await linger(page)
  await page.keyboard.press('0')
  await shotView(page, '4b-viewer-picture')
  await go('voiceover.wav')
  await until('the audio to load', () => viewer('voiceover.wav').locator('audio').evaluate((a: HTMLAudioElement) => (a.readyState > 0 && a.duration > 2 ? true : null)))
  await go('captions.srt')
  await viewer('captions.srt').getByText('It’s launch day.').waitFor()
  ok('audio has a player, and captions show their words')
  await linger(page)
  await shotView(page, '4c-viewer-text')
  await go('brief.pdf')
  if (await page.evaluate(() => navigator.pdfViewerEnabled)) {
    await until('the PDF reader', async () => (page!.frames().some((f) => f.url().startsWith('blob:')) ? true : null))
    await page.waitForTimeout(1500)
    ok('a PDF goes to the browser’s own reader')
  } else {
    await viewer('brief.pdf').getByText('This file can’t be shown here.').waitFor()
    ok('this browser has no PDF reader, so the PDF says to download it')
  }
  await shotView(page, '4d-viewer-pdf')
  await go('launch-day.prproj')
  await viewer('launch-day.prproj').getByText('This file can’t be shown here.').waitFor()
  await linger(page)
  await shotView(page, '4e-viewer-no-preview')
  const downloading = page.waitForEvent('download')
  await viewer('launch-day.prproj').getByRole('link', { name: 'Download' }).last().click()
  const download = await downloading
  expectEqual('a project file can only be downloaded, under its name', download.suggestedFilename(), 'launch-day.prproj')
  expectEqual('and gives back the original bytes', Buffer.compare(readFileSync(await download.path()), readFileSync(project)), 0)
  const place = async () => (await page!.locator('dialog[open]').getByText(/^File \d of 6$/).textContent())!
  const before = Number((await place()).slice(5, 6))
  // The Download link has the focus, and leaves with its file.
  const [key, by] = before <= 2 ? ['ArrowRight', 2] : ['ArrowLeft', -2]
  await page.keyboard.press(key)
  await page.keyboard.press(key)
  expectEqual('the arrow keys go from file to file', await place(), `File ${before + by} of 6`)
  await page.keyboard.press('Escape')
  await page.locator('dialog[open]').waitFor({ state: 'detached' })

  await open('glendy-1024.png').click()
  await viewer('glendy-1024.png').getByRole('button', { name: 'Delete' }).click()
  const confirm = page.getByRole('dialog', { name: 'Delete glendy-1024.png?' })
  await confirm.waitFor()
  expectEqual('Delete asks first', d1Rows(`select 1 from video_asset where video_id = '${videoId}'`).length, 6)
  await linger(page)
  await shot(page, '5-delete')
  await confirm.getByRole('button', { name: 'Delete file' }).click()
  await confirm.waitFor({ state: 'detached' })
  await open('glendy-1024.png').waitFor({ state: 'detached' })
  expectEqual('then the row and its object are gone', r2Keys(String(saved(FILES[2]).key)).length, 0)

  section('Drafts')
  const addDraft = async (file: string, note: string) => {
    await page!.getByRole('button', { name: 'Upload new draft' }).click()
    const dialog = page!.getByRole('dialog', { name: 'Upload new draft' })
    await dialog.getByLabel('Video file').setInputFiles(file)
    await dialog.getByLabel('What changed? (optional)').fill(note)
    await linger(page!)
    await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
  }
  const player = page.locator('section video').first()
  const showing = (n: number) => page!.getByLabel(`Launch day vlog, version ${n}`, { exact: true }).waitFor()
  await addDraft(v1, 'First cut. Color bars stand in for the intro.')
  await showing(1)
  ok('the first draft is v1, in the player')
  await linger(page)
  // No connection at all when the next one is sent, which used to replace the page with an error screen.
  const offline = (route: import('playwright-core').Route) => route.abort()
  const failed = page.getByText('launch-cut-2.mp4 didn’t upload')
  await page.route('**/_serverFn/**', offline)
  await addDraft(v2, 'Swapped the intro for the test pattern and tightened the ending.')
  await failed.waitFor()
  await page.waitForTimeout(500)
  await showing(1)
  ok('sent with no connection, a draft fails on the page, with v1 still in the player')
  await page.unroute('**/_serverFn/**', offline)
  // Then the connection drops while it goes up, for longer than a part is retried.
  let dropped = 0
  await page.route('**/api/video-files/draft/*/parts/*', (route) => (dropped++, route.abort()), { times: 3 })
  await page.getByRole('button', { name: 'Try again' }).click()
  await until('three dropped tries', async () => (dropped === 3 ? true : null))
  await failed.waitFor()
  await shot(page, '6-draft-failed')
  await linger(page)
  await page.getByRole('button', { name: 'Try again' }).click()
  await showing(2)
  await page.getByText('Swapped the intro for the test pattern', { exact: false }).first().waitFor()
  ok('a dropped upload says so, and Try again makes it v2 with its note, now in the player')
  expectEqual(
    'versions are 1 and 2, the second follows the first, and the dropped one has no number',
    JSON.stringify(d1Rows(`select d.version_number as n, p.version_number as after, d.status from video_draft d left join video_draft p on p.id = d.parent_draft_id where d.video_id = '${videoId}' order by d.version_number`)),
    JSON.stringify([{ n: null, after: null, status: 'uploading' }, { n: 1, after: null, status: 'ready' }, { n: 2, after: 1, status: 'ready' }]),
  )
  const tab = (name: string) => page!.getByRole('tab', { name: new RegExp(`^${name}`) }).click()
  await tab('Versions')
  const versions = page.getByRole('list', { name: 'Versions' }).getByRole('link')
  expectEqual('newest first', (await versions.locator('.sr-only').allTextContents()).map((text) => text.replace(/[\u2068\u2069]/g, '')).join(), 'Version 2,Version 1')
  await linger(page)
  await shot(page, '7-v2')

  await until('the player to be ready', () => player.evaluate((v: HTMLVideoElement) => (v.readyState > 0 ? true : null)))
  const src = (await player.getAttribute('src'))!
  await player.evaluate((v: HTMLVideoElement) => new Promise<void>((resolve) => ((v.onseeked = () => resolve()), (v.currentTime = 4))))
  expectEqual('the player seeks', await player.evaluate((v: HTMLVideoElement) => v.currentTime), 4)
  await linger(page)
  const ranged = await context.request.get(BASE + src, { headers: { range: 'bytes=1000-1999' } })
  expectEqual('a range of the draft answers 206', `${ranged.status()} ${ranged.headers()['content-range']}`, `206 bytes 1000-1999/${readFileSync(v2).length}`)
  expectEqual('with those bytes', Buffer.compare(await ranged.body(), readFileSync(v2).subarray(1000, 2000)), 0)

  section('The player')
  const state = () => player.evaluate((v: HTMLVideoElement) => `${v.paused ? 'paused' : 'playing'} ${v.playbackRate}x ${v.muted ? 'muted' : 'sound'}`)
  await player.evaluate((v: HTMLVideoElement) => (v.currentTime = 1))
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.getByRole('button', { name: 'Speed 1×' }).click()
  await page.keyboard.press('m')
  expectEqual('Play, the speed button and M do what they say', await state(), 'playing 1.5x muted')
  const narrow = (await player.boundingBox())!.width
  await page.getByRole('button', { name: 'Wide view' }).click()
  const whole = (await page.getByRole('main').boundingBox())!.width
  await until('the wide view', async () => ((await player.boundingBox())!.width === whole ? true : null))
  expectEqual('the wide view fills the width, with the panel underneath, and doesn’t stop the video', `${narrow < whole * 0.7} ${(await page.getByRole('tablist').boundingBox())!.y > (await player.boundingBox())!.y + (await player.boundingBox())!.height} ${await state()}`, 'true true playing 1.5x muted')
  await page.keyboard.press('k')
  expectEqual('K pauses it', (await state()).split(' ')[0], 'paused')
  await tab('Comments')
  await linger(page)
  await shot(page, '7a-wide')
  await page.getByRole('button', { name: 'Compact view' }).focus()
  await player.evaluate((v: HTMLVideoElement) => (v.currentTime = 5.5))
  await page.keyboard.press('ArrowLeft')
  expectEqual('the left arrow goes back 5 seconds', await player.evaluate((v: HTMLVideoElement) => v.currentTime), 0.5)
  await page.getByLabel('Volume').focus()
  await page.keyboard.press('Home')
  const silent = await state()
  await page.getByRole('button', { name: 'Unmute' }).click()
  expectEqual('the volume at 0 mutes, and Unmute brings the sound back', `${silent}, ${await state()} ${await player.evaluate((v: HTMLVideoElement) => v.volume)}`, 'paused 1.5x muted, paused 1.5x sound 1')
  // The pointer rests on a control for longer than the controls stay by themselves.
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.getByRole('button', { name: 'Speed 1.5×' }).hover()
  await page.waitForTimeout(2800)
  await page.mouse.down()
  await page.mouse.up()
  expectEqual('a control under the pointer stays while the video plays', (await state()).split(' ').slice(0, 2).join(' '), 'playing 2x')
  await player.evaluate((v: HTMLVideoElement) => v.pause())
  const speeds: number[] = []
  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: /^Speed / }).click()
    speeds.push(await player.evaluate((v: HTMLVideoElement) => v.playbackRate))
  }
  expectEqual('the speeds go round: slower, normal and faster', speeds.join(' '), '0.5 1 1.5 2')
  await page.getByRole('button', { name: 'Compact view' }).click()
  await page.getByRole('button', { name: 'Full screen' }).click()
  await page.getByRole('button', { name: 'Exit full screen' }).waitFor()
  await linger(page)
  await page.keyboard.press('f')
  await page.getByRole('button', { name: 'Full screen', exact: true }).waitFor()
  ok('Full screen and F go in and out of it')
  await player.evaluate((v: HTMLVideoElement) => ((v.playbackRate = 1), (v.muted = false)))

  section('Review comments')
  const box = page.getByLabel('Add a comment')
  const list = page.getByRole('region', { name: 'Comments' })
  const comment = (text: string) => list.getByRole('listitem').filter({ hasText: text })
  const at = () => player.evaluate((v: HTMLVideoElement) => `${v.currentTime} ${v.paused ? 'paused' : 'playing'}`)
  const seek = (s: number) => player.evaluate((v: HTMLVideoElement, to) => new Promise<void>((resolve) => ((v.onseeked = () => resolve()), (v.currentTime = to))), s)
  await list.getByText('No comments on this version.').waitFor()
  await player.evaluate((v: HTMLVideoElement) => ((v.muted = true), v.play()))
  await box.focus()
  expectEqual('writing a comment pauses the player', await player.evaluate((v: HTMLVideoElement) => v.paused), true)
  await seek(4.6)
  await page.getByLabel('At 0:04').waitFor()
  await box.fill('This shot runs too long.')
  await linger(page)
  // The answer to the first try is lost after the comment was saved.
  await page.route('**/_serverFn/**', async (route) => (await route.fetch(), route.abort()), { times: 1 })
  await page.getByRole('button', { name: 'Comment', exact: true }).click()
  await page.getByText('That didn’t post.').waitFor()
  expectEqual('a comment whose answer was lost keeps its words', await box.inputValue(), 'This shot runs too long.')
  await page.getByRole('button', { name: 'Comment', exact: true }).click()
  await comment('This shot runs too long.').waitFor()
  await until('the box to clear', async () => ((await box.inputValue()) === '' ? true : null))
  await page.getByLabel('At 0:04').uncheck()
  await box.fill('Love the pace overall.')
  await tab('Files')
  await tab('Comments')
  expectEqual('a look at another tab changes nothing about it', `${await box.inputValue()} ${await page.getByLabel('At 0:04').isChecked()}`, 'Love the pace overall. false')
  await page.getByRole('button', { name: 'Comment', exact: true }).click()
  await comment('Love the pace overall.').waitFor()
  expectEqual('after a note on the whole video, the next one has a time again', await page.getByLabel('At 0:04').isChecked(), true)
  const stored = () => JSON.stringify(d1Rows(`select c.body, c.time_ms as ms, d.version_number as v from video_comment c join video_draft d on d.id = c.draft_id where d.video_id = '${videoId}' order by c.created_at`))
  expectEqual('and is saved once, at its moment; the other is on the whole video', stored(), JSON.stringify([{ body: 'This shot runs too long.', ms: 4600, v: 2 }, { body: 'Love the pace overall.', ms: null, v: 2 }]))
  await page.getByRole('tab', { name: 'Comments 2' }).waitFor()
  await seek(1)
  await comment('This shot runs too long.').getByRole('button', { name: 'Show 0:04 in the player' }).click()
  await until('the player to move', async () => ((await at()) === '4.6 paused' ? true : null))
  ok('its time moves the player there')
  await seek(1)
  await tab('Files')
  await player.evaluate((v: HTMLVideoElement) => ((v.muted = true), v.play()))
  await open('captions.srt').click()
  await viewer('captions.srt').waitFor()
  expectEqual('opening a file pauses the cut', (await at()).split(' ')[1], 'paused')
  await page.keyboard.press('Escape')
  await page.locator('button[title="This shot runs too long."]').click()
  await until('the mark to move the player', async () => ((await at()) === '4.6 paused' ? true : null))
  await comment('This shot runs too long.').waitFor()
  ok('so does its mark on the timeline, which brings the comments back')
  await comment('This shot runs too long.').getByRole('button', { name: 'Reply' }).click()
  await page.getByLabel('Your reply').fill('Cut it to two seconds.')
  await page.getByRole('button', { name: 'Send reply' }).click()
  await page.getByLabel('Your reply').waitFor({ state: 'detached' })
  await comment('This shot runs too long.').getByText('Cut it to two seconds.').first().waitFor()
  await linger(page)
  await shot(page, '7b-comments')
  await box.fill('Half a thought')
  await tab('Versions')
  await versions.first().getByText('2 open comments').waitFor()
  await versions.filter({ hasText: 'v1' }).click()
  await showing(1)
  await tab('Comments')
  await list.getByText('No comments on this version.').waitFor()
  expectEqual('a comment not posted yet stays with its version', await box.inputValue(), '')
  await tab('Versions')
  await versions.first().click()
  await showing(2)
  await tab('Comments')
  expectEqual('and is there again on the way back', await box.inputValue(), 'Half a thought')
  await box.fill('')
  ok('a reply joins its thread, and another version has comments of its own')
  await comment('This shot runs too long.').getByRole('button', { name: 'Resolve' }).click()
  await comment('This shot runs too long.').waitFor({ state: 'detached' })
  await page.getByRole('tab', { name: 'Comments 1' }).waitFor()
  await list.getByRole('button', { name: 'Show 1 resolved' }).click()
  await linger(page)
  await comment('This shot runs too long.').getByRole('button', { name: 'Reopen' }).click()
  await page.getByRole('tab', { name: 'Comments 2' }).waitFor()
  ok('Resolve takes it off the open ones, and Reopen puts it back')
  await comment('This shot runs too long.').getByRole('button', { name: 'Delete comment' }).click()
  const remove = page.getByRole('dialog', { name: 'Delete this comment?' })
  await remove.getByText('The comment and its replies are gone for good.').waitFor()
  await linger(page)
  await remove.getByRole('button', { name: 'Delete comment' }).click()
  await remove.waitFor({ state: 'detached' })
  await comment('This shot runs too long.').waitFor({ state: 'detached' })
  expectEqual('Delete asks first, then takes the replies too', stored(), JSON.stringify([{ body: 'Love the pace overall.', ms: null, v: 2 }]))

  // Completing a draft works, but its answer is lost each time, and the user has left for another page and come back.
  let lost = 0
  const losing = async (route: import('playwright-core').Route) => {
    if (route.request().method() !== 'POST' || !(route.request().postData() ?? '').includes('etag')) return route.fallback()
    await route.fetch()
    lost++
    await route.abort()
  }
  await page.route('**/_serverFn/**', losing)
  await addDraft(v1, 'The first cut again, sent over a bad connection.')
  await page.getByRole('link', { name: 'All videos' }).click()
  await page.getByRole('heading', { level: 1, name: 'Videos' }).waitFor()
  await page.getByRole('main').getByRole('link', { name: 'Launch day vlog' }).click()
  await page.getByText('launch-cut-1.mp4 didn’t upload').waitFor()
  await page.unroute('**/_serverFn/**', losing)
  await page.getByRole('button', { name: 'Try again' }).click()
  await showing(3)
  await tab('Versions')
  expectEqual('a draft whose answers were lost, tried again from the page reopened, is one version', `${lost} lost, ${await versions.count()} versions`, '3 lost, 3 versions')

  await versions.filter({ hasText: 'v1' }).click()
  await showing(1)
  await page.getByText('First cut. Color bars', { exact: false }).last().waitFor()
  await page.reload()
  await hydrated(page, 'section video')
  await showing(1)
  ok('v1 shows with its note, and again after a reload')
  expectEqual('under What changed, as a note typed by hand is no prompt', `${await page.getByRole('heading', { name: 'What changed' }).count()} ${await page.getByRole('heading', { name: 'Edit prompt', exact: true }).count()}`, '1 0')
  await linger(page)
  await shot(page, '8-v1')
  const save = page.getByRole('link', { name: /^Download .*launch-cut-1\.mp4/ })
  const [button, speed] = [(await save.boundingBox())!, (await page.getByRole('button', { name: /^Speed/ }).boundingBox())!]
  expectEqual('Download is one button, among the controls, just before the speed', `${await save.count()} ${speed.x - button.x - button.width < 10 && speed.x > button.x} ${button.y === speed.y}`, '1 true true')
  await save.focus()
  const [cutFile] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
  expectEqual('and by keyboard it saves the cut under its name', `${cutFile.suggestedFilename()} ${Buffer.compare(readFileSync(await cutFile.path()), readFileSync(v1))}`, 'launch-cut-1.mp4 0')
  const opacity = () => save.evaluate((el) => getComputedStyle(el.parentElement!.parentElement!).opacity)
  await page.getByRole('heading', { level: 1 }).click()
  await player.evaluate((v: HTMLVideoElement) => ((v.currentTime = 0), (v.muted = true), v.play()))
  await until('Download to leave with the controls while it plays', async () => ((await opacity()) === '0' ? true : null))
  await player.hover()
  await until('Download to come back with the pointer', async () => ((await opacity()) === '1' ? true : null))
  ok('while the video plays, Download comes and goes with the controls')
  await player.evaluate((v: HTMLVideoElement) => v.pause())
  // A window of its own: a resized one repeats stale tiles from the last full-page shot.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', storageState: await context.storageState() })
  const small = await phone.newPage()
  await small.goto(page.url())
  await hydrated(small, 'section video')
  expectEqual('the page fits a phone', await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await shot(small, '9-phone')
  const tap = (await small.getByRole('link', { name: /^Download .*launch-cut-1/ }).boundingBox())!
  expectEqual('Download and Rename are big enough for a finger', `${tap.width >= 44 && tap.height >= 44} ${(await small.getByRole('button', { name: 'Rename or edit description' }).boundingBox())!.width >= 44}`, 'true true')
  await small.getByRole('tab', { name: /^Files/ }).click()
  await small.getByRole('button', { name: 'Open launch-cut-1.mp4' }).click()
  await small.getByRole('dialog').getByRole('button', { name: 'Play', exact: true }).waitFor()
  await small.waitForTimeout(500)
  await shotView(small, '9b-phone-viewer')
  await phone.close()

  await page.getByRole('link', { name: 'All videos' }).click()
  const card = page.getByRole('main').getByRole('link', { name: 'Launch day vlog' })
  await card.waitFor()
  await until('the poster', () => card.locator('img').evaluate((i: HTMLImageElement) => (i.naturalWidth === 480 ? true : null)))
  expectEqual('the list shows v3, 5 files and the poster', /v3.*5 files.*Updated/s.test((await card.innerText()).replace(/[\u2068\u2069]/g, '')), true)
  await linger(page)
  await shot(page, '10-list')

  section('Other languages')
  const abroad = await browser.newContext({ viewport, storageState: await context.storageState() })
  const other = await abroad.newPage()
  other.on('pageerror', (e) => errors.push(e.message))
  for (const [code, dir] of [['ar', 'rtl'], ['de', 'ltr']] as const) {
    await abroad.addCookies([{ name: 'glendy_locale', value: code, url: BASE }])
    const wrong = async () => (dir === 'rtl' ? [...(await misread(other)), ...(await unmirrored(other))] : [])
    await other.goto(`${BASE}/videos`)
    await hydrated(other, 'aside nav a')
    const problems = await wrong()
    await shot(other, `13-${code}-list`)
    await other.goto(`${BASE}/videos/${videoId}`)
    await hydrated(other, 'section video')
    const tabs = other.getByRole('tab')
    for (const [i, name] of ['comments', 'files', 'versions'].entries()) {
      await tabs.nth(i).click()
      await other.waitForTimeout(300)
      problems.push(...(await wrong()))
      await shot(other, `13-${code}-${name}`)
    }
    await tabs.nth(1).click()
    await other.locator('main li button[title="launch-day.prproj"]').click()
    const dialog = other.getByRole('dialog', { name: 'launch-day.prproj', exact: true })
    await dialog.getByRole('link').last().waitFor()
    problems.push(...(await misread(other)))
    await shotView(other, `13-${code}-viewer`)
    expectEqual(`${code}: the pages mirror, and every sentence reads in order`, JSON.stringify([await other.evaluate(() => document.documentElement.dir), ...problems]), JSON.stringify([dir]))
    const order = await dialog.getByText('26').first().evaluate((el) => {
      const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!
      const left = (part: string) => {
        const range = document.createRange()
        range.setStart(words, words.textContent!.indexOf(part))
        range.setEnd(words, words.textContent!.indexOf(part) + part.length)
        return range.getBoundingClientRect().left
      }
      return left('26') < left('MB')
    })
    expectEqual(`${code}: a file's size reads "26 MB", not "MB 26"`, order, true)
  }
  // The longest words: Malayalam's upload button and Filipino's tabs.
  await other.setViewportSize({ width: 390, height: 844 })
  for (const code of ['ml', 'fil']) {
    await abroad.addCookies([{ name: 'glendy_locale', value: code, url: BASE }])
    await other.goto(`${BASE}/videos/${videoId}`)
    await hydrated(other, 'section video')
    const cut = await other.evaluate(() => [
      ...(document.documentElement.scrollWidth > innerWidth ? ['the page scrolls sideways'] : []),
      ...[...document.querySelectorAll('[role=tab]')].filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
    ])
    await shot(other, `13-${code}-phone`)
    expectEqual(`${code}: every label fits a phone`, JSON.stringify(cut), '[]')
  }
  await abroad.close()
  expectEqual('no page or console error but the dropped requests', JSON.stringify(errors.filter((e) => !e.includes('ERR_FAILED'))), '[]')
  const recording = page.video()
  await context.close()

  section('The flag off')
  await stop()
  writeFileSync('.dev.vars', off)
  await start()
  const without = await browser.newContext({ viewport, locale: 'en-US', storageState })
  page = await without.newPage()
  await page.goto(`${BASE}/calendar`)
  await hydrated(page, 'aside nav a')
  expectEqual('the sidebar has no Videos', await page.locator('aside').getByRole('link', { name: 'Videos', exact: true }).count(), 0)
  await shot(page, '11-off-sidebar')
  for (const path of ['/videos', `/videos/${videoId}`]) {
    expectEqual(`${path.replace(videoId, '<id>')} answers 404`, (await page.goto(BASE + path))?.status(), 404)
    await page.getByText('Page not found').waitFor()
  }
  await shot(page, '12-off-page')
  const assetId = d1Rows(`select id from video_asset where video_id = '${videoId}' limit 1`)[0]!.id
  const draftPath = new URL(src, BASE).href
  const status = async (url: string, options?: Parameters<typeof without.request.fetch>[1]) => (await without.request.fetch(url, options)).status()
  const put = { method: 'PUT', headers: { 'sec-fetch-site': 'same-origin' }, data: Buffer.from([0xff, 0xd8]) }
  expectEqual(
    'the draft, an asset, a part and a poster all answer 404 to the signed-in owner',
    [await status(draftPath), await status(`${BASE}/api/video-files/asset/${String(assetId)}`), await status(`${draftPath}/parts/1`, put), await status(`${draftPath}/poster`, put), await status(`${draftPath}/poster`)].join(),
    '404,404,404,404,404',
  )
  // The server function itself, called from the page as a script would.
  const refused = await page.evaluate(async (id) => {
    const path = '/src/server/videos/functions.ts'
    const { updateVideoFn, fetchVideo } = (await import(/* @vite-ignore */ path)) as { updateVideoFn: (o: object) => Promise<unknown>; fetchVideo: (o: object) => Promise<unknown> }
    return JSON.stringify([await updateVideoFn({ data: { videoId: id, title: 'Direct' } }), await fetchVideo({ data: { videoId: id } })])
  }, videoId)
  expectEqual('server functions called directly refuse', refused, JSON.stringify(Array(2).fill({ ok: false, error: 'not_found' })))
  await without.close()

  if (OUT && recording) {
    ffmpeg('-i', await recording.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/walkthrough.mp4`)
    ffmpeg('-i', `${OUT}/walkthrough.mp4`, '-vf', 'fps=6,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse', `${OUT}/walkthrough.gif`)
    rmSync(`${OUT}/raw`, { recursive: true, force: true })
  }
  console.log(`\nPASS: ${checksPassed()} checks`)
} catch (error) {
  await failureShot(page)
  console.error(`\nFAIL after ${checksPassed()} passing checks:\n  ${error instanceof Error ? error.message : String(error)}\n\n--- last dev server output ---\n${log.slice(-3000)}`)
  process.exitCode = 1
} finally {
  await browser.close()
  await stop().catch(() => {})
  rmSync(media, { recursive: true, force: true })
  restoreDevVarsAfterVerify()
}
