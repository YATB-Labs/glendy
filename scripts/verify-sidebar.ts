// Drives the app sidebar in installed Chrome as a new user (docs/design/app-sidebar.md): open by default, collapsed to the
// icon rail with a click and with the keyboard, on every signed-in page, after a reload and after leaving the app, with
// tooltips on hover and focus, What's new and its unread dot, the account menu, Spanish, a phone, and the width the carousel board
// gets back at 1024, 1280 and 1440 px. With an output dir it saves screenshots and a recording as mp4 and GIF (needs ffmpeg).
// Usage: `npm run verify:sidebar [-- <out-dir>]` starts its own `vite dev` on port 3187 (VERIFY_PORT) on a fresh state and
// the fake .dev.vars.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { ACCOUNT, hydrated, logOutFromMenu, pickLanguage, signInAgent, signUpAndOnboard, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3187'}`
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
if (await fetch(BASE).then(() => true, () => false)) throw new Error(`${BASE} already answers: pass a free VERIFY_PORT`)
const STATE = process.env.VERIFY_STATE ?? freshState(Date.now())
const PAGES = ['/calendar', '/posts', '/carousels', '/styles', '/uploads', '/brand', '/team', '/mcp', '/support']
const SUPPORT = { VITE_PUBLIC_SUPPORT_EMAIL: 'help@example.com', VITE_PUBLIC_SUPPORT_BOOKING_URL: 'https://example.com/book' }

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
  const publish = (day: number) => {
    const release = join(drafts, `2026-01-0${day}-verify-sidebar-${day}.md`)
    writeFileSync(release, `---\ntitle: Sidebar check ${day}\ndate: 2026-01-0${day}\nversion: v0.${day}\ncategory: [Editor]\nsummary: A release.\nshortVideoUrl:\nlongVideoUrl:\nprNumbers: [1]\ninApp: true\n---\n- one\n`)
    execFileSync('npm', ['run', '-s', 'changelog:publish', '--', release, '--persist-to', STATE], { stdio: 'inherit' })
  }
  // One release, so the sidebar has its What's new pill. It is read already: the user signs up after it.
  publish(1)
  installFakeDevVarsForVerify(BASE)
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, ...SUPPORT, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: STATE },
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

  // The Support page: from the sidebar in English, then in Spanish and Arabic, wide and on a phone.
  const help = await browser.newContext({ viewport, locale: 'en-US', storageState, ...(OUT ? { recordVideo: { dir: `${OUT}/raw-support`, size: viewport } } : {}) })
  const h = await help.newPage()
  const helpErrors: string[] = []
  h.on('pageerror', (e) => helpErrors.push(e.message))
  h.on('console', (m) => m.type() === 'error' && helpErrors.push(m.text()))
  await help.route(SUPPORT.VITE_PUBLIC_SUPPORT_BOOKING_URL, (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Booking page</h1>' }))
  await h.goto(`${BASE}/calendar`)
  await hydrated(h, 'aside button[aria-expanded]')
  await linger(h)
  await app(h).getByRole('link', { name: 'Support', exact: true }).click()
  await h.getByRole('heading', { level: 1, name: 'Support' }).waitFor()
  check(new URL(h.url()).pathname === '/support' && (await h.title()).includes('Support'), 'Support in the sidebar opens /support')
  await linger(h)
  const popup = help.waitForEvent('page')
  await h.locator('main').getByRole('link', { name: 'Book a call' }).click()
  const booking = await popup
  await booking.waitForURL(SUPPORT.VITE_PUBLIC_SUPPORT_BOOKING_URL)
  check((await booking.evaluate(() => window.opener)) === null && new URL(h.url()).pathname === '/support', 'Book a call opens the booking page in a new tab, with no opener')
  await booking.close()
  for (const [code, dir] of [['en', 'ltr'], ['es', 'ltr'], ['ar', 'rtl']]) {
    await help.addCookies([{ name: 'glendy_locale', value: code, url: BASE }])
    for (const width of [1280, 390]) {
      await h.setViewportSize({ width, height: width === 390 ? 844 : 720 })
      await h.goto(`${BASE}/support`)
      await hydrated(h, ACCOUNT)
      const main = h.locator('main')
      const mail = main.locator('a[href^="mailto:"]')
      const book = main.locator('a[target=_blank]')
      const seen = [
        await h.evaluate(() => `${document.documentElement.lang} ${document.documentElement.dir}`),
        await mail.getAttribute('href'),
        (await mail.innerText()).replace(/[\u2068\u2069]/g, ''),
        await book.getAttribute('href'),
        await book.getAttribute('rel'),
        await h.locator('aside a[aria-current=page]').getAttribute('href'),
        await h.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      ].join(' | ')
      const { VITE_PUBLIC_SUPPORT_EMAIL: to, VITE_PUBLIC_SUPPORT_BOOKING_URL: url } = SUPPORT
      check(seen === [`${code} ${dir}`, `mailto:${to}`, to, url, 'noopener noreferrer', '/support', true].join(' | '), `/support in ${code} at ${width} px: ${seen}`)
      await linger(h)
      await shot(h, `support-${code}-${width}`)
    }
  }
  check(helpErrors.length === 0, `/support has no page or console error${helpErrors.length ? `, but ${JSON.stringify(helpErrors.slice(0, 3))}` : ''}`)
  await help.close()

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
  await page.setViewportSize({ width: 1280, height: 560 })
  const account = (await page.locator(ACCOUNT).boundingBox())!
  await links.last().focus()
  check(account.y + account.height <= 560 && (await links.last().evaluate((el) => el.getBoundingClientRect().bottom <= el.closest('nav')!.getBoundingClientRect().bottom)), 'on a short window the sections scroll, and the account button stays in view')
  await shot(page, 'sidebar-short')
  await page.setViewportSize(viewport)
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
  // A release published while the app is open: the shell's next reload, here from the toggle, brings only the dot.
  publish(2)
  await toggle(page).click()
  await toggle(page).click()
  await dot.waitFor()
  await page.waitForTimeout(500)
  check((await page.getByRole('dialog', { name: "What's new" }).count()) === 0, 'a release published while the app is open shows the dot and does not open the drawer')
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

  // Keyboard only: from the logo, Tab reaches the toggle, the team, every section, What's new and the account.
  await aside.getByRole('link').first().focus()
  const team = (await aside.locator('button[aria-haspopup=menu]').first().getAttribute('aria-label'))!.replace(/[\u2068\u2069]/g, '')
  const stops: string[] = []
  for (let i = 0; i < names.length + 4; i++) {
    await page.keyboard.press('Tab')
    stops.push(
      await page.evaluate(() => {
        const el = document.activeElement!
        const tip = el.querySelector('span[class*="rail:absolute"]')
        return `${(el.getAttribute('aria-label') ?? el.textContent!).replace(/[\u2068\u2069]/g, '')}:${tip && getComputedStyle(tip).opacity}`
      }),
    )
    if (OUT) await page.waitForTimeout(250)
  }
  check(stops.join() === ['Expand sidebar', team, ...names, "What's new", 'Account: Sidebar Check'].map((n) => `${n}:1`).join(), `Tab reaches everything on the rail, each with its tooltip (${stops.map((x) => x.split(':')[0]).join(', ')})`)
  await shot(page, 'rail-keyboard')
  await toggle(page).focus()
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/_serverFn/'))
  await page.keyboard.press('Enter')
  await until('the open sidebar', async () => ((await widthOf(aside)) === 240 ? true : null), 5_000)
  check((await toggle(page).evaluate((el) => el === document.activeElement)) && (await page.locator(ACCOUNT).getByText('Sidebar Check').isVisible()), 'Enter expands it, focus stays on the toggle, and the account shows its name')
  await linger(page)

  // Leaving before the choice is saved would bring the rail back.
  await saved

  // The account menu, by keyboard, on the open sidebar, the rail and a phone.
  const button = page.locator(ACCOUNT)
  const focused = () => page.evaluate(() => (document.activeElement as HTMLElement).innerText.replace(/\s+/g, ' ').trim())
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key)
    return focused()
  }
  const inView = () =>
    aside.locator('div:has(> [role=menu])').evaluate((el) => {
      const b = el.getBoundingClientRect()
      return b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight && el.contains(document.elementFromPoint(b.right - 20, b.top + b.height / 2))
    })
  await button.focus()
  const walked = [await press('Enter'), await press('ArrowDown'), await press('ArrowDown'), await press('ArrowDown'), await press('End'), await press('Home')]
  check(walked.join() === 'Language English,Account,Log out,Language English,Log out,Language English', `Enter opens the account menu, and the arrows, Home and End move in it (${walked.join(', ')})`)
  const address = aside.locator('p[title]')
  await address.evaluate((el) => (el.textContent = `${'a.very.long.address'.repeat(4)}@example.com`))
  check((await inView()) && (await address.evaluate((el) => el.scrollWidth > el.clientWidth && el.clientHeight <= 24)), 'a long email is cut off on one line')
  await linger(page)
  await shot(page, 'account-menu')
  check((await press('ArrowRight')) === 'English' && (await aside.getByRole('menuitemradio', { checked: true }).innerText()) === 'English', 'the right arrow opens the languages, on the current one')
  check((await press('f')) === 'Filipino' && (await press('f')) === 'Français', 'a letter goes to the next language that starts with it')
  await linger(page)
  await shot(page, 'account-languages')
  // Only the save: the shell's own refresh is a GET, and failing that replaces the page with an error.
  await page.route('**/_serverFn/**', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await page.keyboard.press('Enter')
  await aside.getByRole('alert').waitFor()
  check((await inView()) && (await focused()) === 'Français', 'a language that fails to save says so, and keeps the menu and the focus')
  await shot(page, 'account-failed')
  await page.unroute('**/_serverFn/**')
  check((await press('ArrowLeft')) === 'Language English', 'the left arrow goes back')
  await page.keyboard.press('Escape')
  check((await aside.getByRole('menu').count()) === 0 && (await button.evaluate((el) => el === document.activeElement)), 'Escape closes it and gives the focus back')
  await press('ArrowDown')
  await page.keyboard.press('Tab')
  check((await aside.getByRole('menu').count()) === 0 && !(await aside.evaluate((el) => el.contains(document.activeElement))), 'Tab closes it and goes on to the page')
  await button.click()
  await page.mouse.click(900, 300)
  check((await aside.getByRole('menu').count()) === 0, 'a click elsewhere closes it')
  for (const [name, size] of [['rail', viewport], ['short', { width: 1280, height: 560 }], ['phone', { width: 390, height: 844 }], ['small-phone', { width: 320, height: 640 }]] as const) {
    if (name === 'rail') await toggle(page).click()
    await page.setViewportSize(size)
    await button.click()
    const menu = await inView()
    await linger(page)
    await shot(page, `account-menu-${name}`)
    await aside.getByRole('menuitem', { name: 'Language' }).click()
    check(menu && (await inView()) && (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)), `${name}: the menu and its languages open over the page, whole`)
    await shot(page, `account-languages-${name}`)
    await page.keyboard.press('Escape')
  }
  await page.setViewportSize(viewport)
  const expanded = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes('/_serverFn/'))
  await toggle(page).click()
  await expanded

  // The board, with the Text tool open.
  const { url } = await (await signInAgent(page, BASE))('create_carousel')
  await open(new URL(String(url)).pathname)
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
  await pickLanguage(page, 'Español')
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
    phone === '390 true false' && (await labelsFit()) && (await nav.getByRole('link', { name: 'Publicaciones' }).isVisible()) && (await page.locator(ACCOUNT).isVisible()) && !(await aside.getByRole('button', { name: 'Expandir la barra lateral' }).isVisible()),
    'on a phone the top bar is as before: text sections, the account button, no toggle',
  )
  await shot(page, 'phone')
  await page.setViewportSize(viewport)
  await logOutFromMenu(page, BASE)
  check(true, 'Log out works from the rail')
  check(errors.length === 0, `no page or hydration error${errors.length ? `, but ${JSON.stringify(errors.slice(0, 3))}` : ''}`)
  await context.close()

  if (OUT) {
    for (const [from, name, raw] of [[page, 'walkthrough', 'raw'], [h, 'support', 'raw-support']] as const) {
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', await from.video()!.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/${name}.mp4`])
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/${name}.mp4`, '-vf', 'fps=8,scale=960:-1:flags=lanczos', `${OUT}/${name}.gif`])
      rmSync(`${OUT}/${raw}`, { recursive: true, force: true })
    }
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
