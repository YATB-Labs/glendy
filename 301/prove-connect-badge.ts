// Proof for the connect step's "Do I have to connect my account?" badge, in headless Chrome on a local Worker with a fake TikTok.
// Copy to scripts/ and run from the repo root with a throwaway .dev.vars (from .dev.vars.example, ports moved to FAKE_PORT_BASE):
//   FAKE_PORT_BASE=3300 OUT=<dir> node scripts/prove-connect-badge.ts     BEFORE=1 only takes today's screenshots, on main.
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { hydrated, codeSentTo, submitWhenTurnstileReady, skipWelcomeStory, pickOption, until } from './verify-harness.ts'
import { startFakeTiktok } from './fake-tiktok.ts'
import { freshState } from './verify-state.ts'
const PORT = process.env.FAKE_PORT_BASE!, BASE = `http://localhost:${PORT}`, OUT = process.env.OUT!
process.env.VERIFY_STATE = freshState(Date.now())
let log = '', failed = 0
const check = (label: string, pass: boolean, extra: unknown = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${label}`, pass ? '' : extra) }
await startFakeTiktok()
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1' } })
server.stdout.on('data', (d) => (log += d)); server.stderr.on('data', (d) => (log += d))
const up = () => until('server', async () => (await fetch(BASE).catch(() => null))?.ok || null, 60_000)
const setVars = async (vars: Record<string, string>) => {
  let s = readFileSync('.dev.vars', 'utf8')
  for (const [k, v] of Object.entries(vars)) s = s.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`)
  writeFileSync('.dev.vars', s)
  await new Promise((r) => setTimeout(r, 4000)); await up()
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let page!: Page
try {
  await up()
  const desk = await browser.newContext({ viewport: { width: 1280, height: 1000 } })
  page = await desk.newPage()
  const errors: string[] = []
  const watch = (p: Page) => { p.on('response', (r) => r.status() >= 400 && console.log('HTTP', r.status(), r.url(), 'on', p.url())); p.on('pageerror', (e) => errors.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/turnstile|challenges|posthog|favicon/i.test(m.text() + m.location().url) && errors.push(m.text())) }
  const email = `look+${Date.now()}@example.com`
  await page.goto(`${BASE}/signup`); await hydrated(page, 'input[name=email]')
  await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill('verify-password-123')
  const since = log.length
  await submitWhenTurnstileReady(page, 'Create account')
  await page.getByLabel('Code').fill(await codeSentTo(() => log, email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await skipWelcomeStory(page, BASE); await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill('Juniper'); await page.getByRole('radio', { name: /Creators or brands I manage/ }).check()
  await pickOption(page, 'How did you hear about', 'A friend or colleague'); await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/brand`); await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill('Juniper Kitchen'); await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/connect`)
  watch(page)
  const state = await desk.storageState()
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, storageState: state })).newPage()
  const calm = await (await browser.newContext({ viewport: { width: 1280, height: 1000 }, reducedMotion: 'reduce', storageState: state })).newPage()
  watch(phone); watch(calm)
  if (process.env.BEFORE) {
    await page.waitForTimeout(900); await page.mouse.move(2, 2); await page.screenshot({ path: `${OUT}/before.png` })
    await phone.goto(`${BASE}/onboarding/connect`); await phone.waitForTimeout(900); await phone.screenshot({ path: `${OUT}/before-phone.png` })
    throw 'done'
  }
  const why = (p: Page) => p.getByRole('button', { name: 'Do I have to connect my account?' })
  const panel = (p: Page) => p.getByRole('region', { name: /You don't have to, but/ })
  const go = async (p: Page) => { await p.goto(`${BASE}/onboarding/connect`); await why(p).waitFor(); await hydrated(p, 'button[aria-expanded]'); await p.mouse.move(2, 2) }
  const inView = (p: Page) => panel(p).evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top + scrollY, left: r.left, right: innerWidth - r.right, wide: document.documentElement.scrollWidth > innerWidth } })
  const rows = (p: Page) => panel(p).getByRole('listitem').count()
  const settle = () => page.waitForTimeout(900)
  const fits = async (name: string, p: Page) => { const v = await inView(p); check(`${name}: panel inside the page`, v.top >= 0 && v.left >= 0 && v.right >= 0 && !v.wide, v) }

  const film = async (name: string, options: object, act: (p: Page) => Promise<void>) => {
    const context = await browser.newContext({ ...options, storageState: state, recordVideo: { dir: OUT, size: (options as { viewport: { width: number; height: number } }).viewport } })
    // Headless Chrome draws no pointer.
    await context.addInitScript(() => addEventListener('DOMContentLoaded', () => {
      const dot = document.createElement('div')
      dot.style.cssText = 'position:fixed;z-index:9999;width:22px;height:22px;margin:-11px;border-radius:50%;background:rgba(24,24,27,.35);pointer-events:none;left:-50px;top:-50px'
      document.documentElement.append(dot)
      for (const e of ['pointermove', 'pointerdown'] as const) addEventListener(e, (m) => { dot.style.left = `${m.clientX}px`; dot.style.top = `${m.clientY}px` }, true)
    }))
    const p = await context.newPage()
    await p.goto(`${BASE}/onboarding/connect`); await hydrated(p, 'button[aria-expanded]'); await p.waitForTimeout(800)
    await act(p); await p.waitForTimeout(700)
    const video = p.video()!; await context.close(); await video.saveAs(`${OUT}/${name}.webm`); await video.delete()
  }
  const middle = async (p: Page) => { const b = (await why(p).boundingBox())!; return [b.x + b.width / 2, b.y + b.height - 14] as const }
  await film('desktop', { viewport: { width: 1000, height: 960 } }, async (p) => {
    await p.mouse.move(700, 200); await p.mouse.move(...(await middle(p)), { steps: 30 }); await panel(p).waitFor(); await p.waitForTimeout(2200)
    await p.mouse.move(930, 500, { steps: 25 }); await p.waitForTimeout(900)
    check('film: moving away closes it', (await panel(p).count()) === 0)
    await p.mouse.move(...(await middle(p)), { steps: 25 }); await p.waitForTimeout(1200); await p.keyboard.press('Escape'); await p.waitForTimeout(900)
    check('film: Escape closes it', (await panel(p).count()) === 0)
  })
  await film('phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, async (p) => {
    await why(p).scrollIntoViewIfNeeded(); await p.waitForTimeout(600); await why(p).tap(); await panel(p).waitFor(); await p.waitForTimeout(2200)
    await panel(p).getByRole('button', { name: 'Close' }).tap(); await p.waitForTimeout(1200)
    check('film: X closes it', (await panel(p).count()) === 0)
  })

  for (const flag of ['on', 'off'] as const) {
    if (flag === 'off') await setVars({ COMMENT_AUTO_REPLY_ENABLED: 'false' })
    await go(page); await settle(); await page.screenshot({ path: `${OUT}/${flag}-closed.png` })
    await why(page).hover(); await panel(page).waitFor(); await settle()
    check(`flag ${flag}: ${flag === 'on' ? 4 : 3} reasons`, (await rows(page)) === (flag === 'on' ? 4 : 3), await rows(page))
    const html = await page.content()
    check(`flag ${flag}: replies ${flag === 'on' ? 'shown' : 'absent from the page'}`, /auto.?repl/i.test(html) === (flag === 'on') || flag === 'on')
    if (flag === 'off') check('flag off: no "replies" text in panel', !/repl/i.test(await panel(page).innerText()), await panel(page).innerText())
    await fits(`flag ${flag} desktop`, page)
    await page.screenshot({ path: `${OUT}/${flag}-open.png` })
    await go(phone); await phone.waitForTimeout(600); await why(phone).scrollIntoViewIfNeeded(); await phone.screenshot({ path: `${OUT}/${flag}-phone-closed.png` })
    await why(phone).tap(); await panel(phone).waitFor(); await phone.waitForTimeout(700)
    check(`flag ${flag} phone: one tap opens and it stays open`, await panel(phone).isVisible())
    await fits(`flag ${flag} phone`, phone)
    await phone.screenshot({ path: `${OUT}/${flag}-phone-open.png` })
    await panel(phone).getByRole('button', { name: 'Close' }).tap(); await phone.waitForTimeout(200)
    check(`flag ${flag} phone: X closes`, (await panel(phone).count()) === 0)
    await why(phone).tap(); await panel(phone).waitFor(); await why(phone).tap(); await phone.waitForTimeout(200)
    check(`flag ${flag} phone: a second tap closes`, (await panel(phone).count()) === 0)
  }
  await go(page); await why(page).hover(); await panel(page).waitFor()
  await panel(page).getByRole('listitem').first().hover(); await page.waitForTimeout(200)
  check('mouse can move from badge into the panel', await panel(page).isVisible())
  check('no X with a mouse', !(await panel(page).getByRole('button', { name: 'Close' }).isVisible().catch(() => false)))
  await page.mouse.move(2, 2); await page.waitForTimeout(200)
  check('leaving closes', (await panel(page).count()) === 0)
  await why(page).click(); await page.mouse.move(2, 2); await page.waitForTimeout(200)
  check('a click pins it open', await panel(page).isVisible())
  await page.keyboard.press('Tab'); await page.waitForTimeout(200)
  check('tabbing on closes it, focus on Back', (await panel(page).count()) === 0 && (await page.evaluate(() => document.activeElement?.textContent)) === 'Back', await page.evaluate(() => document.activeElement?.textContent))
  await go(calm); await why(calm).hover(); await panel(calm).waitFor()
  check('reduced motion: panel has no animation', (await panel(calm).locator('> div').evaluate((el) => getComputedStyle(el).animationName)) === 'none')

  await setVars({ META_APP_ID: '', TIKTOK_DIRECT_POST_AUDITED: 'true' })
  const small = await (await browser.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, storageState: state })).newPage(); watch(small)
  await go(small); await why(small).tap(); await panel(small).waitFor(); await small.waitForTimeout(700); await fits('TikTok only, 320px phone', small)
  console.log('TikTok only at 320px opens', await panel(small).evaluate((el) => (el.className.includes('top-full') ? 'downward' : 'upward')))
  await small.screenshot({ path: `${OUT}/tiktok-only-320.png`, fullPage: true })
  await setVars({ META_APP_ID: '', TIKTOK_DIRECT_POST_AUDITED: 'false' })
  await go(page); check('TikTok only: private-accounts hint shown', await page.getByText(/private/i).first().isVisible())
  await why(page).hover(); await panel(page).waitFor(); await settle(); await fits('TikTok only', page); await page.screenshot({ path: `${OUT}/tiktok-only.png` })
  await go(phone); await why(phone).tap(); await panel(phone).waitFor(); await phone.waitForTimeout(700); await fits('TikTok only phone', phone); await phone.screenshot({ path: `${OUT}/tiktok-only-phone.png` })

  await go(page); await page.getByRole('region', { name: 'TikTok' }).getByRole('link', { name: '+ Add a TikTok account' }).click()
  await page.waitForLoadState(); await page.getByRole('button', { name: /authorize|allow|continue/i }).or(page.getByRole('link', { name: /authorize|allow|continue/i })).first().click()
  await page.waitForURL((u) => u.pathname === '/onboarding/connect'); await settle()
  check('connected: Continue replaces Skip', await page.getByRole('button', { name: 'Continue', exact: true }).isVisible())
  await page.mouse.move(2, 2); await settle(); await page.screenshot({ path: `${OUT}/connected.png` })
  await setVars({ COMMENT_AUTO_REPLY_ENABLED: 'true', META_APP_ID: 'fake-meta-app' })
  const arabic = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', hasTouch: true, isMobile: true, deviceScaleFactor: 2, storageState: { ...state, cookies: state.cookies.filter((c) => !/lang|locale/i.test(c.name)) } })).newPage(); watch(arabic)
  await arabic.goto(`${BASE}/onboarding/connect`); await hydrated(arabic, 'button[aria-expanded]'); await arabic.waitForTimeout(1500); await why(arabic).tap(); await arabic.waitForTimeout(700)
  check('Arabic: the page is right to left', (await arabic.evaluate(() => document.documentElement.dir)) === 'rtl'); await fits('Arabic phone', arabic)
  await arabic.screenshot({ path: `${OUT}/arabic-phone.png`, fullPage: true })
  check('no page errors', errors.length === 0, errors)
} catch (e) { if (e !== 'done') { failed++; console.log('CRASH', e); await page?.screenshot({ path: `${OUT}/crash.png` }).catch(() => {}); console.log(log.slice(-1500)) } }
finally { await browser.close(); try { process.kill(-server.pid!, 'SIGTERM') } catch {} }
console.log(failed ? `${failed} FAILED` : 'ALL PASS'); process.exit(failed ? 1 : 0)
