// Drives passwords in installed Chrome: a reset by emailed link (unknown address, used, replaced and expired links), changing
// one with a second browser signed in, the first password of an account that has none, what happens to a connected AI agent,
// and the email that says a password changed.
// Usage: `npm run verify:password [-- <out-dir>]` starts its own `vite dev` on port 3195 (VERIFY_PORT) on a fresh state and
// the fake .dev.vars. With an output dir it saves screenshots at 1280 and 390 px, and a video of each browser.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { ACCOUNT, codeSentTo, d1Rows, expectEqual, failureShot, hydrated, logOutFromMenu, ok, section, shots, signInAgent, signUpAndOnboard, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3195'}`
const OUT = process.argv[2]
if (OUT) {
  mkdirSync(OUT, { recursive: true })
  process.env.VERIFY_SHOTS = OUT
}
if (await fetch(BASE).then(() => true, () => false)) throw new Error(`${BASE} already answers: pass a free VERIFY_PORT`)
process.env.VERIFY_STATE ??= freshState(Date.now())

const ORIGINAL = 'verify-password-123' // What signUpAndOnboard signs up with.
const AFTER_RESET = 'reset-password-456'
const AFTER_CHANGE = 'changed-password-789'

let log = ''
let current: Page | undefined
const errors: string[] = []
const browsers = new Map<string, Page>()

async function open(browser: Browser, name: string) {
  const viewport = { width: 1280, height: 800 }
  const page = await (await browser.newContext({ viewport, locale: 'en-US', ...(OUT && { recordVideo: { dir: `${OUT}/raw`, size: viewport } }) })).newPage()
  browsers.set(name, page)
  page.setDefaultTimeout(15_000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && /hydrat|did not match/i.test(m.text()) && errors.push(m.text()))
  return page
}
const go = async (page: Page, path: string, ready = 'main form button, form button') => {
  current = page
  await page.goto(path.startsWith('http') ? path : BASE + path)
  await hydrated(page, ready)
}
const resetMails = (email: string, since: number) => [...log.slice(since).matchAll(new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\s+Subject: Reset your [^\\n]*\\s+Text: (\\S+)`, 'g'))]
/** The emails to `email` that say its password changed, once there are `count`. Answers the newest one's text. */
const changedMail = (email: string, count: number) =>
  until(`${count} emails about a changed password`, () => {
    const files = [...log.matchAll(new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\s+Subject: Your [^\\n]*password was changed\\s+Text: (\\S+)`, 'g'))]
    return files.length === count ? readFileSync(files[count - 1][1], 'utf8') : null
  })
/** The link in the newest reset email to `email` after `since`. The log names the file that holds the text. */
const resetLink = (email: string, since: number) =>
  until(`reset link to ${email}`, () => {
    const file = resetMails(email, since).at(-1)?.[1]
    return file ? (/http\S+\/reset-password#[\w-]+/.exec(readFileSync(file, 'utf8'))?.[0] ?? null) : null
  })

async function askForReset(page: Page, email: string) {
  const since = log.length
  await go(page, '/forgot-password')
  await page.getByLabel('Email').fill(email)
  await submitWhenTurnstileReady(page, 'Email me a reset link')
  const said = page.getByRole('status')
  await said.waitFor()
  return { since, said: (await said.innerText()).replace(/[\u2068\u2069]/g, '').replace(email, '<email>') }
}

async function logIn(page: Page, email: string, password: string) {
  await go(page, '/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await submitWhenTurnstileReady(page, 'Log in')
}
async function refused(page: Page, email: string, password: string) {
  await logIn(page, email, password)
  await page.getByRole('alert').getByText('Invalid email or password').waitFor()
}
async function accepted(page: Page, email: string, password: string, lands = '/accounts') {
  await logIn(page, email, password)
  await page.waitForURL(BASE + lands)
}
async function connectAgent(page: Page) {
  const agent = await signInAgent(page, BASE)
  await agent('verify_connection')
  return () => agent('list_brands').then(() => 'works', (e: Error) => /HTTP \d+/.exec(e.message)?.[0] ?? e.message)
}

async function fillNew(page: Page, password: string, again = password) {
  await page.getByLabel('New password', { exact: true }).fill(password)
  await page.getByLabel('Confirm new password').fill(again)
}
const linkEnded = (page: Page) => page.getByRole('heading', { name: 'This link no longer works' }).waitFor()

installFakeDevVarsForVerify(BASE)
const server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1' } })
server.stdout.on('data', (d: Buffer) => (log += d.toString()))
server.stderr.on('data', (d: Buffer) => (log += d.toString()))
const chrome = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await until('the local Worker', () => fetch(`${BASE}/login`).then((r) => (r.ok ? true : null), () => null), 90_000)

  const laptop = (current = await open(chrome, 'laptop'))
  await signUpAndOnboard(laptop, BASE, () => log, 'Paula Password')
  const email = String(d1Rows(`select email from user`)[0].email)

  const agent = await connectAgent(laptop)
  expectEqual('an AI agent is connected', await agent(), 'works')

  section('Forgot password')
  const phone = (current = await open(chrome, 'phone'))
  await go(phone, '/login')
  await shots(phone, 'login')
  await phone.getByRole('link', { name: 'Forgot password?' }).click()
  await phone.waitForURL(`${BASE}/forgot-password`)
  await shots(phone, 'forgot-password')
  const unknown = await askForReset(phone, 'nobody@example.com')
  await shots(phone, 'forgot-password-sent')
  const known = await askForReset(phone, email)
  expectEqual('an unknown address gets the same answer', unknown.said, known.said)
  const link = await resetLink(email, known.since)
  expectEqual('and no email', resetMails('nobody@example.com', 0).length, 0)
  const secret = link.split('#')[1]
  expectEqual('the database does not hold the secret', JSON.stringify(d1Rows('select * from verification')).includes(secret), false)

  const response = await phone.goto(link)
  expectEqual('the reset page can’t be framed', response!.headers()['x-frame-options'], 'DENY')
  await hydrated(phone, 'form button')
  await fillNew(phone, AFTER_RESET, 'something-else-1')
  await phone.getByRole('button', { name: 'Save password' }).click()
  await phone.getByText('The passwords don’t match.').waitFor()
  await shots(phone, 'reset-password-mismatch')
  await fillNew(phone, 'short')
  await phone.getByRole('button', { name: 'Save password' }).click()
  expectEqual('a short password is stopped', await phone.getByLabel('New password', { exact: true }).evaluate((el: HTMLInputElement) => el.validity.tooShort), true)
  await fillNew(phone, AFTER_RESET)
  await phone.getByRole('button', { name: 'Save password' }).click()
  await phone.getByRole('heading', { name: 'Your password is saved' }).waitFor()
  await shots(phone, 'reset-password-saved')
  expectEqual('no session is left', d1Rows('select count(*) as n from session')[0].n, 0)
  await laptop.goto(`${BASE}/accounts`)
  await laptop.waitForURL(`${BASE}/login`)
  ok('a browser that was signed in is sent to log in')
  await refused(phone, email, ORIGINAL)
  await shots(phone, 'old-password-refused')
  ok('the old password no longer works')
  await accepted(phone, email, AFTER_RESET, '/mcp')
  await hydrated(phone, ACCOUNT)
  await shots(phone, 'agents-after-reset')
  ok('the new one does, and opens the page that connects an agent')
  expectEqual('the agent is disconnected', await agent(), 'HTTP 401')
  const told = await changedMail(email, 1)
  expectEqual('an email says so, with a way to take the account back', told.includes('any connected AI agents were disconnected') && told.includes(`${BASE}/forgot-password`), true)
  const reconnected = await connectAgent(phone)

  section('Links that no longer work')
  await go(phone, link, 'a')
  await linkEnded(phone)
  await shots(phone, 'reset-link-used')
  ok('a used link says so, and offers a new one')
  const older = await resetLink(email, (await askForReset(phone, email)).since)
  await go(laptop, older)
  const newer = await resetLink(email, (await askForReset(phone, email)).since)
  await fillNew(laptop, 'from-an-old-link-1')
  await laptop.getByRole('button', { name: 'Save password' }).click()
  await linkEnded(laptop)
  ok('a new link ends the older one, also on a page already open')
  d1Rows(`update verification set expires_at = ${Date.now() - 1000} where identifier like 'password-link:%'`)
  await go(phone, newer, 'a')
  await linkEnded(phone)
  ok('an expired link no longer works')

  section('Change password')
  await accepted(laptop, email, AFTER_RESET)
  await hydrated(laptop, ACCOUNT)
  await laptop.locator(ACCOUNT).click()
  await shots(laptop, 'account-menu')
  await laptop.getByRole('menuitem', { name: 'Account' }).click()
  await laptop.waitForURL(`${BASE}/account`)
  await hydrated(laptop, 'main form button')
  await laptop.getByLabel('Current password').fill('not-my-password')
  await fillNew(laptop, AFTER_CHANGE)
  await laptop.getByRole('button', { name: 'Change password' }).click()
  await laptop.getByText('Your current password is wrong.').waitFor()
  await shots(laptop, 'change-password-wrong')
  ok('a wrong current password is refused')
  await laptop.getByLabel('Current password').fill(AFTER_RESET)
  await laptop.getByRole('button', { name: 'Change password' }).click()
  await laptop.getByText('Password saved. Your other devices were logged out.').waitFor()
  await shots(laptop, 'change-password-saved')
  await phone.goto(`${BASE}/accounts`)
  await phone.waitForURL(`${BASE}/login`)
  ok('the other browser is logged out')
  expectEqual('the agent stays connected', await reconnected(), 'works')
  expectEqual('an email says the password changed', (await changedMail(email, 2)).includes('Your other devices were logged out.'), true)
  await laptop.goto(`${BASE}/accounts`)
  await hydrated(laptop, ACCOUNT)
  expectEqual('this one stays signed in', laptop.url(), `${BASE}/accounts`)
  await refused(phone, email, AFTER_RESET)
  await accepted(phone, email, AFTER_CHANGE)
  ok('only the changed password works')

  section('A first password')
  // What an account made with an email code looks like: no credential row.
  d1Rows(`delete from account`)
  await go(laptop, '/account', 'main form button')
  await laptop.getByRole('heading', { name: 'Set password' }).waitFor()
  expectEqual('a recent sign-in needs no code and no current password', await laptop.locator('main input').count(), 2)
  await shots(laptop, 'set-password')
  for (const table of ['session', 'user']) d1Rows(`update ${table} set created_at = created_at - ${16 * 60_000}`)
  await fillNew(laptop, ORIGINAL)
  await laptop.getByRole('button', { name: 'Set password' }).click()
  await laptop.getByText('Confirm it’s you with a code to set a password.').waitFor()
  expectEqual('an older one is refused by the server', d1Rows('select count(*) as n from account')[0].n, 0)
  await shots(laptop, 'set-password-confirm')
  const since = log.length
  await submitWhenTurnstileReady(laptop, 'Email me a code')
  await laptop.getByLabel('Code').fill(await codeSentTo(() => log, email, since))
  await laptop.getByRole('button', { name: 'Continue' }).click()
  await fillNew(laptop, ORIGINAL)
  await laptop.getByRole('button', { name: 'Set password' }).click()
  await laptop.getByText('Password saved. Your other devices were logged out.').waitFor()
  await laptop.getByRole('heading', { name: 'Change password' }).waitFor()
  await changedMail(email, 3)
  ok('an email says a password was saved')
  await logOutFromMenu(laptop, BASE)
  await accepted(laptop, email, ORIGINAL)
  ok('the code confirms them, and the new password logs in')

  section('Right to left on a phone, and the limit')
  await laptop.setViewportSize({ width: 390, height: 844 })
  await laptop.context().addCookies([{ name: 'glendy_locale', value: 'ar', url: BASE }])
  for (const path of ['/account', '/forgot-password']) {
    await go(laptop, path)
    expectEqual(`${path} in ar doesn’t scroll sideways`, await laptop.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  }
  await phone.context().clearCookies()
  await go(phone, '/forgot-password')
  await phone.getByLabel('Email').fill('nobody@example.com')
  await until('the limit', async () => {
    await submitWhenTurnstileReady(phone, 'Email me a reset link')
    const status = phone.getByRole('status')
    const alert = phone.getByRole('alert')
    await status.or(alert).waitFor()
    if (await alert.isVisible()) return (await alert.innerText()) === 'Too many attempts. Wait a minute and try again.' || null
    await go(phone, '/forgot-password')
    await phone.getByLabel('Email').fill('nobody@example.com')
    return null
  }, 40_000)
  await shots(phone, 'forgot-password-limited')
  ok('asking again and again is stopped')
  expectEqual('no reset secret reached the server’s log', log.includes(secret), false)
  expectEqual('no page or hydration error', errors.join('\n'), '')
  console.log('\nAll password checks passed')
} catch (error) {
  await failureShot(current)
  console.error(error)
  console.error(log.slice(-3000))
  process.exitCode = 1
} finally {
  for (const [name, page] of browsers) {
    await page.context().close()
    await page.video()?.saveAs(`${OUT}/${name}.webm`)
  }
  await chrome.close()
  try {
    if (server.pid) process.kill(-server.pid, 'SIGTERM')
  } catch {
    // Already gone.
  }
  restoreDevVarsAfterVerify()
}
