import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from '../scripts/verify-fake-dev-vars.ts'
import { codeSentTo, hydrated, pickOption, skipWelcomeStory, submitWhenTurnstileReady, until } from '../scripts/verify-harness.ts'
import { freshState } from '../scripts/verify-state.ts'
const BASE = 'http://localhost:3163'
const OUT = '.pr-artifacts/proof'
mkdirSync(OUT, { recursive: true })
const STATE = freshState(Date.now())
const ENTRY = process.argv[2] ?? 'content/changelog/2026-12-22-glendy-is-here.md'
let failed = 0
const check = (ok: boolean, msg: string) => { console.log(`${ok ? '✓' : '✗'} ${msg}`); failed += +!ok }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let log = ''
let server: ReturnType<typeof spawn> | undefined
const before = (async () => {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await p.goto('https://glendy.ai/changelog')
  console.log('before (live):', await p.locator('main ol > li').count(), 'entries')
  await p.screenshot({ path: `${OUT}/before-desktop.png` })
})().catch((e) => console.log('before shot failed', String(e)))
try {
  installFakeDevVarsForVerify(BASE)
  server = spawn('npx', ['vite', 'dev', '--port', '3163', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: STATE } })
  server.stdout!.on('data', (d: Buffer) => (log += d))
  server.stderr!.on('data', (d: Buffer) => (log += d))
  await until('the local Worker', () => fetch(`${BASE}/changelog`).then((r) => (r.ok ? true : null), () => null), 90_000)
  const email = `changelog+${Date.now()}@example.com`
  const setup = await browser.newContext()
  const s = await setup.newPage()
  await s.goto(`${BASE}/signup`)
  await hydrated(s, 'input[name=email]')
  await s.getByLabel('Email').fill(email)
  await s.getByLabel('Password').fill('verify-password-123')
  const since = log.length
  await submitWhenTurnstileReady(s, 'Create account')
  await s.getByLabel('Code').fill(await codeSentTo(() => log, email, since))
  await s.getByRole('button', { name: 'Create account' }).click()
  await skipWelcomeStory(s, BASE)
  await hydrated(s, 'input[name=displayName]')
  await s.getByLabel('Your name').fill('Changelog Check')
  await s.getByRole('radio', { name: /Creators or brands I manage/ }).check()
  await pickOption(s, 'How did you hear about', 'A friend or colleague')
  await s.getByRole('button', { name: 'Continue' }).click()
  await s.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(s, 'input[name=brandName]')
  await s.getByLabel('Brand name').fill('Changelog Studio')
  await s.getByRole('button', { name: 'Continue' }).click()
  await s.waitForURL(`${BASE}/onboarding/connect`)
  await s.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
  await s.waitForURL(`${BASE}/mcp`)
  await hydrated(s, 'aside button')
  check((await s.getByRole('button', { name: /What's new/ }).count()) === 0, 'empty database: no What\'s new pill')
  await s.screenshot({ path: `${OUT}/empty-app.png` })
  await s.goto(`${BASE}/changelog`)
  check(await s.getByText('No releases yet.').isVisible(), 'empty database: /changelog says No releases yet')
  await s.screenshot({ path: `${OUT}/empty-changelog.png` })
  const storageState = await setup.storageState()
  execFileSync('npm', ['run', '-s', 'changelog:publish', '--', ENTRY, '--persist-to', STATE], { stdio: 'inherit' })
  const feed = await (await fetch(`${BASE}/changelog/rss.xml`)).text()
  writeFileSync(`${OUT}/rss.xml`, feed)
  check((feed.match(/<item>/g) ?? []).length === 1 && feed.includes('<title>glendy 1.0 — glendy is here</title>') && feed.includes('changelog#glendy-is-here'), 'rss.xml has exactly one item, glendy 1.0')


  const run = async (name: string, viewport: { width: number; height: number }) => {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, storageState, recordVideo: { dir: `${OUT}/raw-${name}`, size: viewport } })
    const p: Page = await ctx.newPage()
    const errors: string[] = []
    p.on('pageerror', (e) => errors.push(String(e)))
    await p.goto(`${BASE}/changelog`)
    await hydrated(p, 'button[aria-pressed]')
    await p.waitForTimeout(1200)
    const entries = p.locator('main ol > li')
    check((await entries.count()) === 1 && (await entries.first().getAttribute('id')) === 'glendy-is-here', `${name}: /changelog shows only glendy 1.0`)
    check((await entries.locator('article > div ul > li').count()) === 7 && !/v0\.\d/.test(await p.locator('main').innerText()), `${name}: 7 bullets, no v0.x left`)
    check((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, `${name}: no sideways scroll`)
    // Off the recording: a full-page shot resizes the recorded viewport.
    const still = await browser.newPage({ viewport, deviceScaleFactor: 2 })
    await still.goto(`${BASE}/changelog`)
    await hydrated(still, 'button[aria-pressed]')
    await still.screenshot({ path: `${OUT}/changelog-${name}.png`, fullPage: true })
    await still.close()
    await p.mouse.move(viewport.width / 2, viewport.height / 2)
    await p.mouse.wheel(0, 500)
    await p.waitForTimeout(1000)
    for (const c of ['MCP & Agents', 'Editor', 'Publishing']) {
      await p.getByRole('button', { name: c, exact: true }).click()
      check((await entries.count()) === 1, `${name}: ${c} filter keeps the entry`)
    }
    await p.goto(`${BASE}/posts`)
    await hydrated(p, 'aside button[aria-haspopup=dialog]')
    await p.waitForTimeout(800)
    await p.getByRole('button', { name: /What's new/ }).click()
    const drawer = p.getByRole('dialog', { name: "What's new" })
    await drawer.waitFor()
    await p.waitForTimeout(1200)
    const row = drawer.locator('ol > li > button')
    check((await row.count()) === 1 && (await row.innerText()).includes('glendy 1.0') && (await row.getAttribute('aria-expanded')) === 'true', `${name}: the drawer shows only glendy 1.0, expanded`)
    check((await drawer.evaluate((el) => el.scrollWidth - el.clientWidth)) === 0, `${name}: the drawer does not overflow`)
    await p.screenshot({ path: `${OUT}/drawer-${name}.png` })
    await drawer.locator('ol').evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }))
    await p.waitForTimeout(1200)
    await p.screenshot({ path: `${OUT}/drawer-${name}-end.png` })
    await row.click()
    check((await row.getAttribute('aria-expanded')) === 'false', `${name}: tapping the only release collapses it`)
    await p.waitForTimeout(500)
    await p.screenshot({ path: `${OUT}/drawer-${name}-collapsed.png` })
    check(errors.length === 0, `${name}: no page errors ${errors.join('; ')}`)
    await ctx.close()
  }
  await Promise.all([run('desktop', { width: 1280, height: 800 }), run('mobile', { width: 390, height: 844 })])
  await before
} finally {
  await browser.close()
  try { if (server?.pid) process.kill(-server.pid, 'SIGTERM') } catch { /* gone */ }
  restoreDevVarsAfterVerify()
}
process.exitCode = failed ? 1 : 0
