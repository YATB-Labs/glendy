// Drives the app sidebar in installed Chrome as a new user (docs/design/app-sidebar.md): open by default, collapsed to the
// icon rail with a click and with the keyboard, on every signed-in page, after a reload and after leaving the app, with
// tooltips on hover and focus, What's new and its unread dot, Log out, Spanish, a phone, and the width the carousel board
// gets back at 1024, 1280 and 1440 px. With an output dir it saves screenshots and a recording as mp4 and GIF (needs ffmpeg).
// Usage: `npm run verify:sidebar [-- <out-dir>]` starts its own `vite dev` on port 3187 (VERIFY_PORT) on a fresh state and
// the fake .dev.vars.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { hydrated, pickOption, signUpAndOnboard, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3187'}`
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
if (await fetch(BASE).then(() => true, () => false)) throw new Error(`${BASE} already answers: pass a free VERIFY_PORT`)
const STATE = process.env.VERIFY_STATE ?? freshState(Date.now())
const PAGES = ['/calendar', '/posts', '/carousels', '/styles', '/uploads', '/brand', '/mcp']

let failed = 0
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  failed += +!ok
}
// Lets the recording show each state; a plain run doesn't wait.
const linger = (page: Page) => (OUT ? page.waitForTimeout(900) : Promise.resolve())
const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: `${OUT}/${name}.png` })
}

const app = (page: Page) => page.locator('aside:has(nav[aria-label="App"], nav[aria-label="Aplicación"])')
const widthOf = async (target: Locator) => Math.round((await target.boundingBox())?.width ?? 0)
/** An element's width once the page has settled: the editor's inspector follows a resize a moment later. */
async function settledWidth(target: Locator) {
  let last = -1
  return until('a steady width', async () => {
    const width = await widthOf(target)
    if (width === last) return width
    last = width
    return null
  })
}
const toggle = (page: Page) => app(page).getByRole('button', { name: /^(Collapse|Expand) sidebar$/ })
const opacity = (label: Locator) => label.evaluate((el) => getComputedStyle(el).opacity)
/** The rail's visible controls that are off its centre line, or past its box. */
const misplaced = (page: Page) =>
  app(page).evaluate((aside) => {
    const box = aside.getBoundingClientRect()
    return [...aside.querySelectorAll('a, button')].filter((el) => {
      const b = el.getBoundingClientRect()
      return b.width > 0 && (b.width < 32 || Math.abs(b.left + b.width / 2 - box.left - box.width / 2) > 1 || b.top < box.top || b.bottom > box.bottom)
    }).length
  })

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const drafts = mkdtempSync(join(tmpdir(), 'glendy-sidebar-'))
let log = ''
let server: ReturnType<typeof spawn> | undefined
try {
  // One release, so the sidebar has its What's new pill.
  const release = join(drafts, '2026-01-01-verify-sidebar.md')
  writeFileSync(release, '---\ntitle: Sidebar check\ndate: 2026-01-01\nversion: v0.1\ncategory: [Editor]\nsummary: A release.\nshortVideoUrl:\nlongVideoUrl:\nprNumbers: [1]\ninApp: true\n---\n- one\n')
  execFileSync('npm', ['run', '-s', 'changelog:publish', '--', release, '--persist-to', STATE], { stdio: 'inherit' })
  installFakeDevVarsForVerify(BASE)
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: STATE },
  })
  server.stdout!.on('data', (d: Buffer) => (log += d.toString()))
  server.stderr!.on('data', (d: Buffer) => (log += d.toString()))
  await until('the local Worker', () => fetch(`${BASE}/login`).then((r) => (r.ok ? true : null), () => null), 90_000)

  const setup = await browser.newContext({ locale: 'en-US' })
  const s = await setup.newPage()
  await signUpAndOnboard(s, BASE, () => log, 'Sidebar Check')
  const storageState = await setup.storageState()
  await setup.close()

  const viewport = { width: 1280, height: 720 }
  const context = await browser.newContext({ viewport, locale: 'en-US', storageState, ...(OUT ? { recordVideo: { dir: `${OUT}/raw`, size: viewport } } : {}) })
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && /hydrat|did not match/i.test(m.text()) && errors.push(m.text()))
  const aside = app(page)
  const nav = aside.getByRole('navigation')
  const links = nav.getByRole('link')
  const labelsFit = () => links.evaluateAll((els) => els.every((el) => {
    const label = el.querySelector('span')!.getBoundingClientRect()
    return label.height <= 24 && label.right <= el.getBoundingClientRect().right - 4
  }))
  const open = async (path: string) => {
    await page.goto(BASE + path)
    await hydrated(page, 'aside button[aria-expanded]')
  }

  await open('/calendar')
  const names = await links.evaluateAll((els) => els.map((el) => el.textContent))
  check((await widthOf(aside)) === 240 && (await toggle(page).getAttribute('aria-expanded')) === 'true', 'a new user gets the open sidebar, 240 px wide')
  check((await links.locator('svg:visible').count()) === names.length && names.length >= PAGES.length, `each of the ${names.length} sections has an icon beside its label`)
  await linger(page)
  await shot(page, 'sidebar-expanded')
  await toggle(page).click()
  await until('the rail', async () => ((await widthOf(aside)) === 64 ? true : null), 5_000)
  await page.mouse.move(700, 400)
  check((await toggle(page).getAttribute('aria-expanded')) === 'false' && (await toggle(page).getAttribute('aria-label')) === 'Expand sidebar', 'the toggle collapses it to a 64 px rail and now says Expand sidebar')
  check((await misplaced(page)) === 0, 'everything on the rail is centred, and nothing is cut off')
  await linger(page)
  await shot(page, 'rail')

  for (const name of names) {
    const link = nav.getByRole('link', { name: name!, exact: true })
    const label = link.locator('span').first()
    const before = await opacity(label)
    await link.hover()
    const [tip, box] = [await opacity(label), await label.boundingBox()]
    check(before === '0' && tip === '1' && box!.x >= 64 && box!.width > 20, `${name}: the rail's icon keeps its name and shows it as a tooltip on hover`)
  }
  await linger(page)
  await shot(page, 'rail-tooltip')

  for (const path of PAGES) {
    await nav.locator(`a[href="${path}"]`).click()
    await page.waitForURL(BASE + path)
    const current = await nav.locator('a[aria-current=page]').evaluateAll((els) => els.map((el) => `${el.getAttribute('href')} ${getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)'}`))
    check((await widthOf(aside)) === 64 && current.join() === `${path} true`, `${path}: still the rail, with its own icon marked`)
    if (OUT) await page.waitForTimeout(400)
  }

  const html = await (await page.request.get(`${BASE}/posts`)).text()
  check(/<aside data-rail="true"/.test(html), "the server's own HTML has the rail, so a reload doesn't jump")
  await page.reload()
  await hydrated(page, 'aside button[aria-expanded]')
  check((await widthOf(aside)) === 64, 'a reload keeps the rail')
  await linger(page)

  const pill = aside.getByRole('button', { name: /What's new/ })
  const dot = aside.getByRole('img', { name: 'Unread' })
  const [dotBox, pillBox] = [await dot.boundingBox(), await pill.boundingBox()]
  check(!!dotBox && dotBox.x >= pillBox!.x && dotBox.x + dotBox.width <= pillBox!.x + pillBox!.width, "What's new keeps its unread dot, on its icon")
  await pill.click()
  await page.getByRole('dialog', { name: "What's new" }).waitFor()
  check((await dot.count()) === 0, 'and opens its drawer, which clears the dot')
  await linger(page)
  // In the browser, so the return draws from the shell's cached loader data. The choice changes first.
  await toggle(page).click()
  await toggle(page).click()
  await page.waitForLoadState('networkidle')
  await pill.click()
  await page.getByRole('link', { name: 'See full changelog' }).click()
  await page.waitForURL(`${BASE}/changelog`)
  await aside.waitFor({ state: 'detached' })
  await page.goBack()
  await aside.waitFor()
  check((await widthOf(aside)) === 64, 'leaving for a page outside the app and coming back keeps the rail')

  // Keyboard only: from the logo, Tab reaches the toggle, every section, What's new and Log out.
  await aside.getByRole('link').first().focus()
  const stops: string[] = []
  for (let i = 0; i < names.length + 3; i++) {
    await page.keyboard.press('Tab')
    stops.push(
      await page.evaluate(() => {
        const el = document.activeElement!
        const tip = el.querySelector('span')
        return `${el.getAttribute('aria-label') ?? el.textContent}:${tip && getComputedStyle(tip).opacity}`
      }),
    )
    if (OUT) await page.waitForTimeout(250)
  }
  check(stops.join() === ['Expand sidebar', ...names, "What's new", 'Log out'].map((n) => `${n}:1`).join(), `Tab reaches everything on the rail, each with its tooltip (${stops.map((x) => x.split(':')[0]).join(', ')})`)
  await shot(page, 'rail-keyboard')
  await toggle(page).focus()
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/_serverFn/'))
  await page.keyboard.press('Enter')
  await until('the open sidebar', async () => ((await widthOf(aside)) === 240 ? true : null), 5_000)
  check((await toggle(page).evaluate((el) => el === document.activeElement)) && (await aside.getByRole('combobox', { name: /^Language/ }).isVisible()), 'Enter expands it, focus stays on the toggle, and the language picker is back')
  await linger(page)

  // Leaving before the choice is saved would bring the rail back.
  await saved

  // The board, with the Text tool open.
  await open('/carousels')
  await page.locator('main').getByRole('button', { name: 'Create from scratch' }).first().click()
  // With the built-in agent on, a dialog offers a style first.
  await page.getByRole('dialog').getByRole('button', { name: 'Start blank' }).click()
  await page.waitForURL(/\/carousels\/(?!new)[^/]+\/[^/]+$/)
  const board = page.locator('[data-workspace]')
  await board.waitFor()
  const rail = page.getByRole('navigation', { name: 'Editor tools' })
  await rail.getByRole('button', { name: 'Text' }).click()
  await page.getByRole('button', { name: 'Add a heading' }).waitFor()
  for (const width of [1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 720 })
    const wide = await settledWidth(board)
    await shot(page, `editor-${width}-expanded`)
    await toggle(page).click()
    await until('the rail', async () => ((await widthOf(aside)) === 64 ? true : null), 5_000)
    await linger(page)
    const narrow = await settledWidth(board)
    check(narrow - wide === 176, `at ${width} px with Text open, collapsing takes the board from ${wide} to ${narrow} px`)
    await nav.getByRole('link', { name: 'Content calendar' }).hover()
    await shot(page, `editor-${width}-rail`)
    await toggle(page).click()
    await until('the open sidebar', async () => ((await widthOf(aside)) === 240 ? true : null), 5_000)
  }
  await page.setViewportSize(viewport)

  // Spanish has the longest labels.
  await pickOption(aside, 'Language', 'Español')
  await page.waitForFunction(() => document.documentElement.lang === 'es')
  await open('/calendar')
  check(await labelsFit(), 'in Spanish every label fits on one line of the open sidebar')
  await linger(page)
  await shot(page, 'es-expanded')
  await aside.getByRole('button', { name: 'Contraer la barra lateral' }).click()
  await aside.getByRole('button', { name: 'Expandir la barra lateral' }).waitFor()
  await nav.getByRole('link', { name: 'Calendario de contenido' }).hover()
  await linger(page)
  await shot(page, 'es-rail')
  check((await widthOf(aside)) === 64, 'and the toggle and tooltips are in Spanish')

  // A phone ignores the choice: this user is collapsed.
  await page.setViewportSize({ width: 390, height: 844 })
  const phone = await aside.evaluate((el) => `${el.getBoundingClientRect().width} ${document.documentElement.scrollWidth <= innerWidth} ${[...el.querySelectorAll('nav svg')].some((svg) => svg.checkVisibility())}`)
  check(
    phone === '390 true false' && (await labelsFit()) && (await nav.getByRole('link', { name: 'Publicaciones' }).isVisible()) && (await aside.getByRole('combobox').isVisible()) && !(await aside.getByRole('button', { name: 'Expandir la barra lateral' }).isVisible()),
    'on a phone the top bar is as before: text sections, the language picker, no toggle',
  )
  await shot(page, 'phone')
  await page.setViewportSize(viewport)
  await aside.getByRole('button', { name: 'Cerrar sesión' }).click()
  await page.waitForURL(`${BASE}/`)
  check(true, 'Log out works from the rail')
  check(errors.length === 0, `no page or hydration error${errors.length ? `, but ${JSON.stringify(errors.slice(0, 3))}` : ''}`)
  await context.close()

  if (OUT) {
    const raw = await page.video()!.path()
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/walkthrough.mp4`])
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/walkthrough.mp4`, '-vf', 'fps=8,scale=960:-1:flags=lanczos', `${OUT}/walkthrough.gif`])
    rmSync(`${OUT}/raw`, { recursive: true, force: true })
  }
} finally {
  await browser.close()
  try {
    if (server?.pid) process.kill(-server.pid, 'SIGTERM')
  } catch {
    // Already gone.
  }
  rmSync(drafts, { recursive: true, force: true })
  restoreDevVarsAfterVerify()
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll sidebar checks passed')
process.exitCode = failed ? 1 : 0
