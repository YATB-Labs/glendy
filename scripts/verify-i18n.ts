// Drives the language toggle in installed Chrome: what the server renders for each cookie and Accept-Language, then the
// landing page and a new user's app switched to Spanish and reloaded. On every Spanish page it looks for hydration errors
// and for words still in English. With an output dir it saves screenshots and a recording as mp4 and GIF (needs ffmpeg).
// Usage: `npm run verify:i18n [-- <out-dir>]` starts its own `vite dev` on port 3157 (VERIFY_PORT) on a fresh state and
// the fake .dev.vars.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { createServer } from 'vite'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { LOCALE_CODES, LOCALES } from '../src/i18n/config.ts'
import { ACCOUNT, codeSentTo, finishWithAgent, hydrated, pickLanguage, pickOption, signInAgent, finishWelcomeStory, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { misread, unmirrored } from './verify-mirror.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3157'}`
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
const APP_PAGES = ['/calendar', '/accounts', '/carousels', '/carousels/new', '/styles', '/styles/new', '/uploads', '/mcp', '/support']

let failed = 0
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  failed += +!ok
}
const linger = (page: Page) => (OUT ? page.waitForTimeout(900) : Promise.resolve())
const shot = async (page: Page, name: string) => {
  if (OUT) await page.screenshot({ path: `${OUT}/${name}.png` })
}

type Catalog = Record<string, Record<string, string | Record<string, string>>>
/** For each language, matches every English text it says differently, its placeholders filled. One it has no translation for shows in English on purpose, so that isn't matched. The catalogs import without extensions, so Vite loads them. */
async function englishLeftIn() {
  const vite = await createServer({ configFile: false, resolve: { tsconfigPaths: true }, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
  const load = async (locale: string) => ((await vite.ssrLoadModule(`/src/i18n/locales/${locale}/index.ts`)) as { default: Catalog }).default
  const catalogs = await Promise.all(LOCALE_CODES.map(async (code) => [code, await load(code)] as const))
  await vite.close()
  const en = Object.fromEntries(catalogs).en
  const textsOf = (catalog: Catalog) => Object.values(catalog).flatMap((file) => Object.values(file).flatMap((m) => (typeof m === 'string' ? [m] : Object.values(m))))
  const hasOwn = (message?: Catalog[string][string]) => Boolean((typeof message === 'object' ? message.other : message)?.trim())
  const only = (catalog: Catalog) => {
    const lacking = Object.entries(en).map(([file, messages]) => [file, Object.fromEntries(Object.entries(messages).filter(([key]) => !hasOwn(catalog[file]?.[key])))])
    const translated = new Set([...textsOf(catalog), ...textsOf(Object.fromEntries(lacking))])
    // A text that is only placeholders and marks would match anything.
    const own = textsOf(en).filter((text) => !translated.has(text) && /[a-z]{2}/i.test(text.replace(/\{\w+\}/g, '')))
    const escaped = (text: string) => text.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
    // "Custom styles", not translated yet, is not the "Custom {name}" that is. Right-to-left pages show it between isolate marks.
    const untranslated = textsOf(Object.fromEntries(lacking)).filter((text) => !text.includes('{')).map(escaped)
    const patterns = own.map((text) => escaped(text).replace(/\{count\}/g, '[\\d.,]+').replace(/\{\w+\}/g, '\\S+'))
    return new RegExp(`^${untranslated.length ? `(?!\\u2066?(?:${untranslated.join('|')})\\u2069?$)` : ''}(?:${patterns.join('|')})$`)
  }
  return Object.fromEntries(catalogs.filter(([code]) => code !== 'en').map(([code, catalog]) => [code, only(catalog)]))
}

/** What a person reads or hears on the page, apart from what is marked as English. */
const words = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement?.closest('script, style, body [lang=en]')) found.push(node.textContent!.trim())
    for (const el of document.querySelectorAll('[aria-label], [placeholder], [title], [alt]')) if (!el.closest('body [lang=en]')) for (const name of ['aria-label', 'placeholder', 'title', 'alt']) found.push(el.getAttribute(name) ?? '')
    return [...found, document.title]
  })

const htmlTag = async (path: string, headers: Record<string, string>) => /<html[^>]*>/.exec(await (await fetch(BASE + path, { headers })).text())?.[0]
const toggle = (page: Page) => page.getByRole('combobox', { name: /^(Language|Idioma)/ })
async function switchTo(page: Page, language: string, code: string) {
  const inApp = (await page.locator(ACCOUNT).count()) > 0
  if (inApp) await pickLanguage(page, language)
  else {
    await toggle(page).click()
    await linger(page)
    await page.getByRole('option', { name: language }).click()
  }
  await page.waitForFunction((lang) => document.documentElement.lang === lang, code)
  await hydrated(page, inApp ? ACCOUNT : '[role=combobox]')
}

const leftIn = await englishLeftIn()
const english = leftIn.es
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let log = ''
let server: ReturnType<typeof spawn> | undefined
try {
  installFakeDevVarsForVerify(BASE)
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, VITE_PUBLIC_OPEN_METRICS_SINCE: '2026-12-22', VITE_PUBLIC_SUPPORT_EMAIL: 'help@example.com', VITE_PUBLIC_SUPPORT_BOOKING_URL: 'https://example.com/book', GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: process.env.VERIFY_STATE ?? freshState(Date.now()) },
  })
  server.stdout!.on('data', (d: Buffer) => (log += d.toString()))
  server.stderr!.on('data', (d: Buffer) => (log += d.toString()))
  await until('the local Worker', () => fetch(`${BASE}/login`).then((r) => (r.ok ? true : null), () => null), 90_000)

  for (const [what, headers, lang] of [
    ['no cookie or Accept-Language', {}, 'en'],
    ['Accept-Language es-MX', { 'accept-language': 'es-MX,es;q=0.9,en;q=0.8' }, 'es'],
    ['the cookie en over Accept-Language es', { 'accept-language': 'es', cookie: 'glendy_locale=en' }, 'en'],
    ['the cookie es over Accept-Language en', { 'accept-language': 'en-US', cookie: 'glendy_locale=es' }, 'es'],
    ['an unknown cookie, then Accept-Language es', { 'accept-language': 'es', cookie: 'glendy_locale=xx' }, 'es'],
    ['an unsupported Accept-Language', { 'accept-language': 'cy' }, 'en'],
    ['Accept-Language zh-TW', { 'accept-language': 'zh-TW' }, 'zh-Hant'],
    ['Accept-Language ar-EG', { 'accept-language': 'ar-EG' }, 'ar'],
  ] as const) {
    const tag = await htmlTag('/login', headers)
    check(Boolean(tag?.startsWith(`<html lang="${lang}" dir="${LOCALES[lang].dir}"`)), `${what}: the server sends ${tag}`)
  }

  const viewport = { width: 1280, height: 800 }
  const context = await browser.newContext({ viewport, locale: 'en-US', ...(OUT ? { recordVideo: { dir: `${OUT}/raw`, size: viewport } } : {}) })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  // The founder's photo is in the deployment's R2, not in a local one, and /nope is a 404 on purpose.
  page.on('console', (m) => m.type() === 'error' && !/\/(site\/founder\/.*|nope)$/.test(m.location().url) && errors.push(m.text()))
  const noErrors = (where: string) => check(errors.splice(0).every((e) => (console.log(`  console: ${e.slice(0, 400)}`), false)), `${where}: no hydration or console error`)
  const allSpanish = async (where: string) => {
    const left = [...new Set((await words(page)).filter((text) => english.test(text)))]
    check((await page.evaluate(() => document.documentElement.lang + document.documentElement.dir)) === 'esltr' && left.length === 0, `${where}: lang="es" dir="ltr", nothing left in English${left.length ? `, but found ${JSON.stringify(left)}` : ''}`)
  }

  const mirrors = async (on: Page, where: string) => {
    const off = await unmirrored(on)
    check(off.length === 0, `${where}: right to left, every box is the mirror image of its place${off.map((box) => `\n    ${box}`).join('')}`)
  }

  // Signed out: the footer's toggle.
  await page.goto(BASE)
  await hydrated(page, '[role=combobox]')
  const seen = (await words(page)).filter((text) => english.test(text)).length
  check((await page.evaluate(() => document.documentElement.lang)) === 'en' && seen > 50, `the landing page opens in English, where the search for English finds ${seen} texts`)
  await linger(page)
  await shot(page, 'landing-en')
  await toggle(page).scrollIntoViewIfNeeded()
  await linger(page)
  await switchTo(page, 'Español', 'es')
  await allSpanish('/ after picking Español')
  await linger(page)
  await page.evaluate(() => scrollTo(0, 0))
  await linger(page)
  await shot(page, 'landing-es')
  const [cookie] = (await context.cookies()).filter((c) => c.name === 'glendy_locale')
  check(cookie?.value === 'es' && cookie.expires > Date.now() / 1000 + 360 * 86_400, 'the choice is a cookie that lasts a year')
  const first = await page.reload()
  check((await first!.text()).includes('<html lang="es" dir="ltr"'), 'after a reload, the server’s own HTML is in Spanish')
  await hydrated(page, '[role=combobox]')
  await allSpanish('/ after a reload')
  await mirrors(page, '/')
  noErrors('/')
  // The blog's and the changelog's URL picks the language, not the cookie.
  for (const path of ['/blog', '/changelog', '/open']) check(Boolean((await htmlTag(path, { cookie: 'glendy_locale=es', 'accept-language': 'es' }))?.startsWith('<html lang="en" dir="ltr"')), `${path} is English with the cookie es`)
  for (const path of ['/es/blog', '/es/blog/instagram-carousel-size-specs-2026', '/es/changelog', '/es/open', '/login', '/signup', '/oauth/authorize', '/nope']) {
    await page.goto(BASE + path)
    await page.waitForTimeout(700)
    await allSpanish(path)
    noErrors(path)
    await mirrors(page, path)
  }

  // A new user, back in English for the forms, then the sidebar's toggle.
  await page.goto(`${BASE}/signup`)
  await hydrated(page, 'input[name=email]')
  await shot(page, 'signup-es')
  await switchTo(page, 'English', 'en')
  const email = `i18n+${Date.now()}@example.com`
  await hydrated(page, 'input[name=email]')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('verify-password-123')
  const since = log.length
  await submitWhenTurnstileReady(page, 'Create account')
  await page.getByLabel('Code').fill(await codeSentTo(() => log, email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.waitForURL(`${BASE}/onboarding/welcome`)
  await hydrated(page, 'main button')
  await page.waitForTimeout(700)
  await mirrors(page, '/onboarding/welcome')
  await context.addCookies([{ name: 'glendy_locale', value: 'ar', url: BASE }])
  await page.reload()
  await hydrated(page, 'main button')
  const jumbled = new Set<string>()
  const screens = await page.locator('main [aria-hidden].flex-1 > span.rounded-full').count()
  for (let screen = 1; screen <= screens; screen++) {
    // The scenes play on their own, so look at each a few times.
    for (let look = 0; look < 5; look++) {
      await page.waitForTimeout(400)
      for (const text of await misread(page)) jumbled.add(text)
    }
    if (screen < screens) await page.locator('main > div:last-child button').first().click()
  }
  check(screens > 1 && jumbled.size === 0, `the welcome story’s ${screens} screens in Arabic: words and numbers in the scenes read in order${[...jumbled].map((text) => `\n    ${text}`).join('')}`)
  await shot(page, 'ar-welcome')
  await context.addCookies([{ name: 'glendy_locale', value: 'en', url: BASE }])
  await page.reload()
  await hydrated(page, 'main button')
  await finishWelcomeStory(page, BASE)
  await hydrated(page, 'input[name=displayName]')
  await switchTo(page, 'Español', 'es')
  await allSpanish('/onboarding/you')
  await mirrors(page, '/onboarding/you')
  await linger(page)
  await shot(page, 'onboarding-es')
  await switchTo(page, 'English', 'en')
  await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill('Language Check')
  await page.getByRole('radio', { name: /Creators or brands I manage/ }).check()
  await pickOption(page, 'How did you hear about', 'A friend or colleague')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill('Language Studio')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/connect`)
  await page.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
  await finishWithAgent(page, BASE)
  const agent = await signInAgent(page, BASE)
  await page.goto(`${BASE}/calendar`)
  await hydrated(page, ACCOUNT)
  errors.splice(0)
  await linger(page)
  await shot(page, 'calendar-en')
  await switchTo(page, 'Español', 'es')
  await linger(page)
  await shot(page, 'calendar-es')
  for (const path of APP_PAGES) {
    await page.goto(BASE + path)
    await hydrated(page, ACCOUNT)
    await page.waitForTimeout(700)
    await allSpanish(path)
    noErrors(path)
    await mirrors(page, path)
    await shot(page, `app${path.replaceAll('/', '-')}-es`)
  }
  // Moving between pages in the browser keeps the language too.
  await page.locator('nav a[href="/accounts"]').click()
  await page.waitForURL(`${BASE}/accounts`)
  await page.locator('main').getByText('Language Studio').waitFor()
  await allSpanish('/accounts through its link')

  // What opens over a page, and the editor. The page stays right to left from here, as a language like Arabic sets it.
  const turn = () => page.evaluate(() => void (document.documentElement.dir = 'rtl'))
  await page.goto(`${BASE}/calendar`)
  await hydrated(page, ACCOUNT)
  await turn()
  await page.locator(ACCOUNT).click()
  await mirrors(page, 'the account menu')
  await page.getByRole('menuitem', { name: 'Idioma' }).click()
  await mirrors(page, 'its language list')
  await page.keyboard.press('Escape')
  // "+ New", in whichever language it has so far.
  await page.getByRole('button', { name: /^\+ / }).first().click()
  const inMenu = page.getByRole('button', { name: 'Nueva publicación', exact: true })
  await inMenu.waitFor()
  await mirrors(page, 'the menu of what to create')
  await inMenu.click()
  await page.getByRole('heading', { name: 'Cuentas conectadas' }).waitFor()
  await page.waitForTimeout(500)
  await mirrors(page, 'the accounts sheet')

  await page.goto(`${BASE}/carousels`)
  await hydrated(page, ACCOUNT)
  await page.getByRole('button', { name: 'Crear desde cero' }).first().click()
  await page.locator('dialog[open]').waitFor()
  await page.waitForTimeout(500)
  await mirrors(page, 'the Create from scratch sheet')
  const { url } = await agent('create_carousel', { title: 'Demo 1' })
  await page.goto(String(url))
  await hydrated(page, '[data-workspace]')
  await page.waitForTimeout(1500)
  await mirrors(page, 'the editor')
  await shot(page, 'ltr-editor')
  await turn()
  const tools = page.getByRole('navigation', { name: 'Herramientas del editor' }).getByRole('button', { pressed: false })
  const panels = await tools.allInnerTexts()
  check(panels.length > 0, `the editor has panels to open: ${panels.join(', ')}`)
  for (const name of panels) {
    await page.getByRole('navigation', { name: 'Herramientas del editor' }).getByRole('button', { name, exact: true }).click()
    await page.waitForTimeout(400)
    await mirrors(page, `the editor’s ${name} panel`)
  }
  const back = page.getByRole('link', { name: 'Volver a De video a carrusel' }).locator('svg').locator('visible=true')
  check((await back.evaluate((svg) => getComputedStyle(svg).scale)) === '-1 1', 'the editor’s back arrow points right')
  await page.getByRole('button', { name: /^Formato de diapositiva/ }).click()
  const [ratioWidth, ratioHeight] = await Promise.all(['Ancho', 'Alto'].map((side) => page.getByLabel(`${side} de la proporción`).boundingBox()))
  check(ratioWidth!.x < ratioHeight!.x, 'a custom ratio still reads width first')
  await shot(page, 'rtl-editor')
  noErrors('right to left')

  // Every language, on the landing page and in the app, wide and on a phone; the right-to-left ones on every page, and first, because they take longest. Six at a time.
  const editor = new URL(page.url()).pathname
  const signedIn = await context.storageState()
  await context.close()
  const queue = LOCALE_CODES.filter((code) => code !== 'en').sort((a, b) => LOCALES[b].dir.localeCompare(LOCALES[a].dir))
  await Promise.all(
    [1, 2, 3, 4, 5, 6].map(async () => {
      const each = await browser.newContext({ storageState: signedIn })
      const on = await each.newPage()
      const problems: string[] = []
      on.on('pageerror', (e) => problems.push(e.message.slice(0, 300)))
      on.on('console', (m) => m.type() === 'error' && !/\/site\/founder\//.test(m.location().url) && problems.push(m.text().slice(0, 300)))
      for (let code = queue.shift(); code; code = queue.shift()) {
        await each.addCookies([{ name: 'glendy_locale', value: code, url: BASE }])
        for (const width of [1280, 390]) {
          await on.setViewportSize({ width, height: 800 })
          for (const path of LOCALES[code].dir === 'rtl' ? ['/', `/${code}/blog`, `/${code}/blog/instagram-carousel-size-specs-2026`, `/${code}/changelog`, `/${code}/open`, ...APP_PAGES, editor] : ['/', `/${code}/open`, '/calendar']) {
            await on.goto(BASE + path)
            await hydrated(on, path === '/' || path.startsWith(`/${code}/`) ? '[role=combobox]' : path === editor ? '[data-workspace]' : ACCOUNT)
            const at = `${path} at ${width} px`
            const root = await on.evaluate(() => ({ tag: `${document.documentElement.lang} ${document.documentElement.dir}`, over: document.documentElement.scrollWidth - innerWidth }))
            if (root.tag !== `${code} ${LOCALES[code].dir}`) problems.push(`${at} is ${root.tag}`)
            if (root.over > 0) problems.push(`${at} scrolls ${root.over} px sideways`)
            problems.push(...(await words(on)).filter((text) => leftIn[code].test(text) && !('intl' in LOCALES[code] && /^[A-Z][a-z]{2}$/.test(text))).map((text) => `${at} has English: ${text}`))
            if (LOCALES[code].dir === 'rtl') problems.push(...(await unmirrored(on)).map((box) => `${at} does not mirror ${box}`))
            problems.push(...(await misread(on)).map((text) => `${at} reads in the wrong order: ${text}`))
            if (width === 1280 && path === '/calendar') {
              const wrapped = await on.locator('aside nav a').evaluateAll((links) => links.filter((a) => a.clientHeight > 44 || a.scrollWidth > a.clientWidth).map((a) => a.textContent))
              if (wrapped.length) problems.push(`the sidebar breaks ${wrapped.join(', ')}`)
            }
            await shot(on, `${code}-${path === '/' ? 'landing' : path === editor ? 'editor' : path.slice(1).replaceAll('/', '-')}-${width}`)
          }
        }
        check(problems.length === 0, `${code}: ${LOCALES[code].dir === 'rtl' ? 'every page fits' : 'the landing page, the open metrics and the calendar fit'}, with no English and no error${problems.splice(0).map((p) => `\n    ${p}`).join('')}`)
      }
      await each.close()
    }),
  )

  const phone = await browser.newContext({ viewport: { width: 320, height: 640 }, locale: 'es-MX' })
  const m = await phone.newPage()
  for (const path of ['/', '/login']) {
    await m.goto(BASE + path)
    await hydrated(m, '[role=combobox]')
    check((await m.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, `on a 320 px phone set to Mexican Spanish, ${path} does not scroll sideways`)
    const covered = await toggle(m).evaluate((el) => {
      const [box, logo] = [el, document.querySelector('a[href="/"]')!].map((e) => e.getBoundingClientRect())
      return box.left < logo.right && box.right > logo.left && box.top < logo.bottom && box.bottom > logo.top
    })
    check(!covered, `on ${path}, the toggle leaves the logo clear at 320 px`)
    await mirrors(m, `${path} at 320 px`)
    await shot(m, `phone${path === '/' ? '-landing' : path.replace('/', '-')}-es`)
  }
  await phone.close()

  if (OUT) {
    const raw = await page.video()!.path()
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/walkthrough.mp4`])
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/walkthrough.mp4`, '-vf', 'fps=6,scale=800:-1:flags=lanczos', `${OUT}/walkthrough.gif`])
    rmSync(`${OUT}/raw`, { recursive: true, force: true })
  }
} finally {
  await browser.close()
  try {
    if (server?.pid) process.kill(-server.pid, 'SIGTERM')
  } catch {
    // Already gone.
  }
  restoreDevVarsAfterVerify()
}
console.log(failed ? `\n${failed} check(s) failed` : '\nAll language checks passed')
process.exitCode = failed ? 1 : 0
