// Screen recordings of video to carousel (docs/design/carousel-editor.md) for PR review: one paced recording per flow,
// against a local Worker, the fake TikTok, Apify and AI servers, and the fixture video, the way verify:flow runs.
// verify:flow proves the behavior; this only films it, so a viewer can follow each step.
// Usage: npm run record:carousel   (needs the fake-server .dev.vars verify:flow uses, ffmpeg, a running Docker engine;
// run it at least a minute after verify:flow, which shares the code-send limit)
// Writes <flow>.mp4, <flow>-preview.gif and export-vs-editor.png to OUT (default .pr-artifacts/<branch>).
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { type Browser, type BrowserContextOptions, chromium, type Locator, type Page } from 'playwright-core'
import { FAKE_AI_PORT, startFakeAi } from './fake-ai.ts'
import { startFakeApify } from './fake-apify.ts'
import { FAKE_TIKTOK_PORT, startFakeTiktok } from './fake-tiktok.ts'
import { drawSlides } from './verify-editor.ts'
import { d1Rows, finishWithAgent, hydrated, pickOption, signInAgent, until, skipWelcomeStory } from './verify-harness.ts'

const devVars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string | undefined>
const BASE = new URL(devVars.BETTER_AUTH_URL ?? '').origin
// Model calls cost money, so the recording never reaches a real gateway.
if (devVars.AI_GATEWAY_BASE_URL !== `http://localhost:${FAKE_AI_PORT}`) throw new Error(`Point AI_GATEWAY_BASE_URL in .dev.vars at the fake AI server (http://localhost:${FAKE_AI_PORT})`)
if (devVars.TIKTOK_AUTH_ORIGIN !== `http://localhost:${FAKE_TIKTOK_PORT}`) throw new Error('Point the TIKTOK_* values in .dev.vars at the fake TikTok server, as in .dev.vars.example')

const branch = execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim().replaceAll('/', '-')
const OUT = resolve(process.env.OUT ?? `.pr-artifacts/${branch}`)
mkdirSync(OUT, { recursive: true })
const raw = mkdtempSync(join(tmpdir(), 'glendy-record-'))
const DESKTOP = { width: 1280, height: 800 }
// FLOWS=e-export films only those flows. a-draft makes the carousel every later flow opens, so it always runs.
const ONLY = process.env.FLOWS?.split(',')
const PHONE = { width: 390, height: 844 }

const fakes = [await startFakeTiktok(), await startFakeApify(), await startFakeAi()]
const fakeAi = (path: string) => fetch(`http://localhost:${FAKE_AI_PORT}${path}`, { method: 'POST' })
let serverLog = ''
const server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true })
server.stdout.on('data', (d: Buffer) => (serverLog += d.toString()))
server.stderr.on('data', (d: Buffer) => (serverLog += d.toString()))

// Headless Chrome draws no pointer, so the page draws one: a dot that follows the pointer and shrinks on press.
const POINTER = `addEventListener('DOMContentLoaded', () => {
  const dot = document.createElement('div')
  const at = JSON.parse(sessionStorage.getItem('pointer') || '[-40,-40]')
  dot.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(239,68,68,.45);border:2px solid #fff;box-shadow:0 0 0 1.5px rgba(0,0,0,.35);transition:transform .12s'
  const place = (x, y) => { dot.style.left = x + 'px'; dot.style.top = y + 'px'; sessionStorage.setItem('pointer', JSON.stringify([x, y])) }
  place(at[0], at[1])
  document.documentElement.append(dot)
  addEventListener('pointermove', (e) => place(e.clientX, e.clientY), true)
  addEventListener('pointerdown', (e) => { place(e.clientX, e.clientY); dot.style.transform = 'scale(.55)' }, true)
  addEventListener('pointerup', () => (dot.style.transform = ''), true)
})`

const beat = (page: Page, ms = 900) => page.waitForTimeout(ms)

/** Glides the pointer to the middle of `target`, so a viewer sees where the click lands. */
async function glide(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded()
  const box = (await target.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 })
  await beat(page, 250)
}

async function click(page: Page, target: Locator, after = 900) {
  await glide(page, target)
  await target.click()
  await beat(page, after)
}

/** Page Down to slide n. A click on the next slide can land on the inspector, which covers it at 1:1. */
async function pageDownTo(page: Page, n: number, after = 900) {
  await page.keyboard.press('PageDown')
  await page.getByRole('region', { name: 'Inspector' }).getByRole('heading', { name: `Slide ${n}`, exact: true }).waitFor()
  await beat(page, after)
}

async function signUpAndConnect(browser: Browser) {
  const context = await browser.newContext({ viewport: DESKTOP })
  const page = await context.newPage()
  const email = `record+${Date.now()}@example.com`
  await page.goto(`${BASE}/signup`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('record-password-123')
  const since = serverLog.length
  const create = page.getByRole('button', { name: 'Create account', exact: true })
  await until('Turnstile token', async () => ((await create.isEnabled()) ? true : null))
  await create.click()
  await page.getByText('Check your email').waitFor()
  const pattern = new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\s+Subject: Your sign-in code: (\\d{6})`)
  const code = await until('the emailed sign-in code', () => serverLog.slice(since).match(pattern)?.[1] ?? null)
  await page.getByLabel('Code').fill(code)
  await create.click()
  await skipWelcomeStory(page, BASE)
  await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill('Dana Kim')
  await page.getByRole('radio', { name: /Myself/ }).check()
  await pickOption(page, 'How did you hear about Glendy?', 'A friend or colleague')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill('Dana Kim')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/connect`)
  const tiktok = page.getByRole('region', { name: 'TikTok' })
  await tiktok.getByText('+ Add a TikTok account', { exact: true }).click()
  await tiktok.getByRole('button', { name: 'Continue to TikTok' }).click()
  await page.waitForURL((url) => url.port === String(FAKE_TIKTOK_PORT))
  await page.getByRole('button', { name: 'Authorize as @dana.kim' }).click()
  await tiktok.getByText('@dana.kim is connected.').waitFor()
  // The page comes back from TikTok server-rendered; a click before hydration does nothing.
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Continue' }).click()
  await finishWithAgent(page, BASE)
  const state = await context.storageState()
  await context.close()
  return state
}

/** Records one flow in a fresh signed-in context, then writes <name>.mp4 and <name>-preview.gif. */
async function record(browser: Browser, storageState: BrowserContextOptions['storageState'], name: string, options: BrowserContextOptions, flow: (page: Page) => Promise<void>) {
  if (ONLY && !ONLY.includes(name) && name !== 'a-draft') return
  console.log(`recording ${name}`)
  const size = options.viewport!
  const context = await browser.newContext({ ...options, storageState, acceptDownloads: true, recordVideo: { dir: raw, size } })
  await context.addInitScript(POINTER)
  const page = await context.newPage()
  try {
    await flow(page)
    await beat(page, 1500)
  } finally {
    // Converted even when the flow fails, so the recording shows where it stopped.
    await context.close()
    const mp4 = join(OUT, `${name}.mp4`)
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', await page.video()!.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4])
    // GitHub plays a GIF inline; keep it under about 8 MB with a two-pass palette at 8 fps.
    const width = size.width > 600 ? 800 : size.width
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', `fps=8,scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer`, join(OUT, `${name}-preview.gif`)])
  }
}

async function main() {
  await until('dev server', async () => (await fetch(BASE).catch(() => null))?.ok || null, 60_000)
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const storageState = await signUpAndConnect(browser)
    const desktop = { viewport: DESKTOP }
    let editor = ''
    const openEditor = async (page: Page) => {
      await page.goto(editor)
      await page.locator('[data-canvas]').waitFor()
      await page.waitForFunction(() => [...document.querySelectorAll('[data-workspace] img[data-slide-photo]')].every((i) => (i as HTMLImageElement).naturalWidth > 0))
      await beat(page, 1200)
    }
    const canvas = (page: Page) => page.locator('[data-canvas]')
    const layer = (page: Page, text: string) => canvas(page).getByRole('button', { name: `Text · ${text}` })

    await record(browser, storageState, 'a-draft', desktop, async (page) => {
      await page.goto(`${BASE}/carousels/new`)
      await hydrated(page, 'main [role=group] button')
      await beat(page, 1200)
      await click(page, page.getByRole('region', { name: 'Your posts' }).getByRole('listitem').getByRole('button', { name: /^Video/ }).first())
      await page.waitForURL((url) => url.searchParams.has('post'))
      await page.getByRole('complementary', { name: 'Selected video' }).getByText('@dana.kim').first().waitFor()
      await beat(page, 1500)
      // A conversion of this fake post from an earlier run would skip the download; start it fresh.
      const post = new URL(page.url()).searchParams.get('post')!
      d1Rows(`delete from video_conversion where post_id = '${post}'`)
      d1Rows(`delete from post_asset where post_id = '${post}'`)
      // Without its assets the post must process again, or a rerun converts a ready post with no video.
      d1Rows(`update post set process_status = null, processed_at = null where id = '${post}'`)
      await click(page, page.getByRole('button', { name: 'Convert to carousel' }))
      await page.getByRole('dialog').getByRole('button', { name: 'Show all' }).click()
      const prompt = (await page.getByRole('dialog').locator('pre').textContent())!
      await beat(page, 1500)
      // The creator's agent runs the prompt: it makes the board, waits for the video and draws the slides.
      const agent = await signInAgent(page, BASE)
      const board = await agent('convert_post', JSON.parse(/convert_post (\{.*?\})/.exec(prompt)![1]) as object)
      editor = String(board.url)
      await page.goto(editor)
      await page.getByRole('button', { name: 'Original post' }).waitFor({ timeout: 240_000 })
      await drawSlides(agent, String(board.carouselId))
      await beat(page, 3000)
    })

    await record(browser, storageState, 'b-editing', desktop, async (page) => {
      await openEditor(page)
      await click(page, page.getByRole('navigation', { name: 'Editor tools' }).getByRole('button', { name: 'Text' }))
      await click(page, page.getByRole('button', { name: 'Add a heading' }))
      const added = layer(page, 'Your words here')
      await glide(page, added)
      await added.dblclick()
      await canvas(page).getByRole('textbox', { name: 'Text' }).waitFor()
      await page.keyboard.type('Ship it', { delay: 120 })
      await beat(page, 500)
      await page.keyboard.press('Escape')
      await beat(page)
      const box = (await layer(page, 'Ship it').boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 })
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2 - 30, box.y + box.height / 2 - 110, { steps: 25 })
      await page.mouse.up()
      await beat(page)
      await click(page, page.getByRole('radiogroup', { name: 'Text color' }).getByRole('radio', { name: '#facc15' }), 1200)
      await click(page, page.getByRole('button', { name: 'Add slide' }), 1200)
      await click(page, page.getByRole('dialog', { name: 'Add slide' }).getByRole('button', { name: 'Hook' }), 1200)
      await page.keyboard.press('Alt+ArrowLeft')
      await beat(page, 1200)
      await pickOption(page, 'Slide shape', '1:1')
      await beat(page, 1500)
      await click(page, page.getByRole('button', { name: 'Undo' }), 1500)
      await click(page, page.getByRole('button', { name: 'Redo' }), 1500)
      await page.locator('header [role=status]:visible').filter({ hasText: /^Saved$/ }).waitFor()
      await beat(page)
      await page.reload()
      await page.getByRole('combobox', { name: /^Slide shape 1:1/ }).waitFor()
      await beat(page, 1200)
      await pageDownTo(page, 2)
      await layer(page, 'Ship it').waitFor()
      await beat(page, 2000)
    })

    await record(browser, storageState, 'c-moment', desktop, async (page) => {
      await openEditor(page)
      const handle = page.getByRole('slider', { name: 'Frame for slide 1' })
      await glide(page, handle)
      const box = (await handle.boundingBox())!
      await page.mouse.down()
      await page.mouse.move(box.x + 160, box.y + box.height / 2, { steps: 40 })
      await page.mouse.up()
      await page.getByText(/^Previewing/).waitFor()
      await beat(page, 2500)
      await click(page, page.getByRole('button', { name: 'Cancel', exact: true }), 1500)
      await handle.focus()
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('ArrowRight')
        await beat(page, 700)
      }
      await beat(page, 1500)
      await click(page, page.getByRole('button', { name: 'Use this moment' }))
      await page.waitForFunction(() => !document.querySelector('[data-canvas] video[data-preview]'), null, { timeout: 15_000 })
      await beat(page, 2500)
    })

    await record(browser, storageState, 'd-panel', desktop, async (page) => {
      await openEditor(page)
      // Page Down opens the next slide with its panel; a click on the empty canvas closes the panel.
      await pageDownTo(page, 2, 2000)
      // The gap just right of the current slide is empty canvas.
      const slide = (await canvas(page).boundingBox())!
      const [x, y] = [slide.x + slide.width + 20, slide.y + slide.height / 2]
      await page.mouse.move(x, y, { steps: 18 })
      await page.mouse.click(x, y)
      await page.getByRole('region', { name: 'Inspector' }).waitFor({ state: 'detached' })
      await beat(page, 2000)
      // With no slide focused, the first Page Down focuses slide 1.
      await pageDownTo(page, 1, 300)
      await pageDownTo(page, 2, 1500)
      // Original post opens the source video in a popover from the top bar.
      await click(page, page.getByRole('button', { name: 'Original post' }), 800)
      const video = page.locator('#source-video video')
      await video.evaluate((v: HTMLVideoElement) => ((v.muted = true), v.play()))
      await beat(page, 3500)
      await click(page, page.getByRole('button', { name: 'Close original post' }), 1500)
    })

    await record(browser, storageState, 'e-export', desktop, async (page) => {
      await openEditor(page)
      await click(page, page.getByRole('button', { name: 'Share', exact: true }), 1800)
      const sheet = page.getByRole('dialog')
      // Slide 2 out, back in, and out again: the button counts the picked slides, and the zip skips 02.jpg.
      await click(page, sheet.getByRole('button', { name: 'Slide 2', exact: true }), 1200)
      await click(page, sheet.getByRole('button', { name: 'Slide 2', exact: true }), 1200)
      await click(page, sheet.getByRole('button', { name: 'Slide 2', exact: true }), 1500)
      const downloaded = page.waitForEvent('download', { timeout: 120_000 })
      await click(page, sheet.getByRole('button', { name: /^Download/ }), 0)
      const zip = join(raw, 'carousel.zip')
      await (await downloaded).saveAs(zip)
      await sheet.getByRole('heading', { name: /carousel is ready/ }).waitFor()
      await beat(page, 3000)
      await click(page, sheet.getByRole('button', { name: 'Close' }))
      await page.mouse.move(1, 1)
      await beat(page, 400)
      const slide = join(raw, 'editor-slide.png')
      await canvas(page).screenshot({ path: slide })
      if (execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).includes('02.jpg')) throw new Error('slide 2 was left out but is in the zip')
      execFileSync('unzip', ['-o', '-q', zip, '01.jpg', '-d', raw])
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', slide, '-i', join(raw, '01.jpg'), '-filter_complex', '[0]scale=-2:720,pad=iw+40:ih:0:0:white[a];[1]scale=-2:720[b];[a][b]hstack', join(OUT, 'export-vs-editor.png')])
    })

    await record(browser, storageState, 'f-captions', desktop, async (page) => {
      await fakeAi('/__fake/reset')
      await fakeAi('/__fake/hold-edits')
      await openEditor(page)
      const inspector = page.getByRole('region', { name: 'Inspector' })
      const panel = inspector.getByRole('region', { name: 'Remove captions' })
      await click(page, inspector.getByRole('button', { name: /^Slide \d+$/ }), 1500)
      await click(page, panel.getByRole('button', { name: 'Remove captions' }), 0)
      await panel.getByText('Removing captions…').waitFor()
      // Seven seconds of the working state on film, then the fake answers.
      await beat(page, 7000)
      await fakeAi('/__fake/release-edits')
      await page.getByRole('status').filter({ hasText: 'Captions removed from slide 1' }).waitFor({ timeout: 60_000 })
      await beat(page, 2500)
      const show = panel.getByRole('radiogroup', { name: 'Versions' })
      await click(page, show.getByRole('radio', { name: 'Original' }), 1800)
      await click(page, show.getByRole('radio', { name: 'No captions' }), 1800)
      await fakeAi('/__fake/reset')
      await fakeAi('/__fake/fail-next-edit')
      await pageDownTo(page, 2)
      // Slide 2 is drawn in layers with no photo; a moment of the video gives it one to clean.
      await page.getByRole('slider', { name: 'Frame for slide 2' }).focus()
      for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
      await click(page, page.getByRole('button', { name: 'Use this moment' }), 1200)
      await click(page, inspector.getByRole('button', { name: /^Slide \d+$/ }), 1200)
      await click(page, panel.getByRole('button', { name: 'Remove captions' }), 0)
      await panel.getByRole('alert').waitFor({ timeout: 60_000 })
      await beat(page, 3500)
    })

    await record(browser, storageState, 'h-layers', desktop, async (page) => {
      await openEditor(page)
      const inspector = page.getByRole('region', { name: 'Inspector' })
      await click(page, page.getByRole('navigation', { name: 'Editor tools' }).getByRole('button', { name: 'Text' }))
      await click(page, page.getByRole('button', { name: 'Add a heading' }), 1500)
      await click(page, inspector.getByRole('radio', { name: 'Pill', exact: true }), 1500)
      await click(page, inspector.getByRole('radio', { name: 'Outline', exact: true }), 1500)
      const row = inspector.getByRole('button', { name: 'Your words here', exact: true }).first()
      await glide(page, row)
      const grip = inspector.getByRole('button', { name: 'Reorder Your words here' }).first()
      const box = (await grip.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 })
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 80, { steps: 30 })
      await beat(page, 400)
      await page.mouse.up()
      await beat(page, 1500)
      await click(page, inspector.getByRole('button', { name: /^Slide \d+$/ }), 1500)
      await click(page, row, 1500)
      await click(page, page.getByRole('button', { name: 'Undo' }), 1200)
      await click(page, page.getByRole('button', { name: 'Undo' }), 1500)
    })

    await record(browser, storageState, 'g-phone', { viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, async (page) => {
      await openEditor(page)
      const tools = page.getByRole('toolbar', { name: 'Tools' })
      const tap = async (target: Locator, after = 2200) => {
        await target.tap()
        await beat(page, after)
      }
      await tap(tools.getByRole('button', { name: 'Frame' }))
      await page.getByRole('region', { name: 'Frame' }).getByRole('slider', { name: 'Frame for slide 1' }).waitFor()
      await tap(tools.getByRole('button', { name: 'Frame' }), 1200)
      // h-layers left two of these on slide 1; the last in the DOM is the one in front.
      await tap(layer(page, 'Your words here').last())
      const layers = page.getByRole('region', { name: 'Layers' })
      await tap(layers.getByRole('button', { name: 'Your words here', exact: true }).first())
      await tap(page.getByRole('region', { name: 'Edit' }).getByRole('button', { name: 'Layers', exact: true }))
      await tap(layers.getByRole('button', { name: /^Slide \d+$/ }))
      await page.getByRole('region', { name: 'Edit' }).getByRole('region', { name: 'Remove captions' }).scrollIntoViewIfNeeded()
      await beat(page, 2200)
    })
    console.log(`recordings in ${OUT}`)
  } finally {
    await browser.close()
  }
}

try {
  await main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  if (server.pid) process.kill(-server.pid, 'SIGTERM')
  for (const fake of fakes) fake.close()
  rmSync(raw, { recursive: true, force: true })
}
