// PostHog end to end against a local capture receiver, on a fresh local Worker (port 3150, VERIFY_PORT to change):
// pageviews with the query and fragment stripped, waitlist_form_succeeded, identify on sign-up, the onboarding funnel's events in
// order (docs/onboarding-funnel.md), an anonymous id after Log out, a browser
// $exception, a Worker $exception from a server function's bad input (frames, no input), and nothing sent with the
// PostHog variables blank. posthog-js drops headless Chrome as a bot, so Chrome runs with a desktop user agent and
// without the AutomationControlled flag. Exits non-zero at the first failed check.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { chromium, type Page } from 'playwright-core'
import { landingCopy } from '../src/lib/site.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { codeSentTo, hydrated, pickOption, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3150'}`
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
installFakeDevVarsForVerify(BASE)
const stateDir = (process.env.VERIFY_STATE ??= freshState(Date.now()))

type Event = { event: string; distinct_id?: string; properties: Record<string, unknown> }
const events: Event[] = []
let requests = 0
const decode = (body: Buffer, url: URL) => {
  if (body[0] === 0x1f && body[1] === 0x8b) return gunzipSync(body).toString('utf8')
  const text = body.toString('utf8')
  const form = new URLSearchParams(text).get('data')
  return form || url.searchParams.get('compression') === 'base64' ? Buffer.from(form ?? text, 'base64').toString('utf8') : text
}
// posthog-js and posthog-node post here; posthog-js also asks for flags and lazy-loads its extensions from /static/.
const receiver = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const url = new URL(req.url ?? '/', 'http://receiver')
    res.setHeader('access-control-allow-origin', req.headers.origin ?? '*')
    res.setHeader('access-control-allow-credentials', 'true')
    res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] ?? '*')
    if (req.method === 'OPTIONS') return res.writeHead(204).end()
    requests++
    const asset = `node_modules/posthog-js/dist/${url.pathname.replace(/^\/static\//, '')}`
    if (url.pathname.startsWith('/static/') && existsSync(asset)) return res.writeHead(200, { 'content-type': 'text/javascript' }).end(readFileSync(asset))
    if (url.pathname.startsWith('/flags')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"flags":{},"featureFlags":{},"featureFlagPayloads":{},"errorsWhileComputingFlags":false}')
    const raw = chunks.length ? decode(Buffer.concat(chunks), url) : ''
    if (raw.trim().startsWith('{') || raw.trim().startsWith('[')) {
      const parsed = JSON.parse(raw) as Event | Event[] | { batch: Event[] }
      events.push(...(Array.isArray(parsed) ? parsed : 'batch' in parsed ? parsed.batch : [parsed]).filter((e) => e?.event))
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(url.pathname.startsWith('/i/v1') ? '{"results":{}}' : '{"status":1}')
  })
})
await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve))
const receiverUrl = `http://127.0.0.1:${(receiver.address() as { port: number }).port}`

let log = ''
let server: ReturnType<typeof spawn> | undefined
async function startWorker(posthog: boolean) {
  log = ''
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir, VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: posthog ? 'phc_local_receiver_only' : '', VITE_PUBLIC_POSTHOG_HOST: posthog ? receiverUrl : '' },
  })
  for (const s of [server.stdout, server.stderr]) s?.on('data', (d: Buffer) => (log += d))
  await until('the local Worker', () => fetch(`${BASE}/`).then((r) => (r.ok ? true : null), () => null), 60_000)
}
const stopWorker = () => {
  if (server?.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
}

let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 600)}`}`)
  checks++
  console.log(`✓ ${what}`)
}
const distinct = (e: Event) => e.distinct_id ?? (e.properties.distinct_id as string | undefined)
const event = (what: string, match: (e: Event) => boolean) => until(what, () => events.find(match) ?? null)

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-blink-features=AutomationControlled'] })
let page: Page | undefined
try {
  await startWorker(true)
  page = await (await browser.newContext({ userAgent: UA })).newPage()

  await page.goto(`${BASE}/privacy?test=discard#technical`)
  const privacy = await event('a $pageview of /privacy', (e) => e.event === '$pageview' && String(e.properties.$current_url).includes('/privacy'))
  expect(privacy.properties.$current_url === `${BASE}/privacy`, '$pageview of /privacy without its query and fragment', privacy.properties.$current_url)
  await page.getByRole('link', { name: 'Terms of Service', exact: true }).click()
  await event('a $pageview of /terms', (e) => e.event === '$pageview' && e.properties.$current_url === `${BASE}/terms`)
  expect(events.filter((e) => e.event === '$pageview').length === 2, 'one $pageview per route: /privacy, then /terms')

  await page.evaluate(() => setTimeout(() => { throw new Error('verify-posthog browser error') }))
  const thrown = await event('a browser $exception', (e) => e.event === '$exception' && JSON.stringify(e.properties).includes('verify-posthog browser error'))
  expect(Boolean(thrown), 'a thrown browser error is a $exception')

  await page.goto(`${BASE}/`)
  const hero = page.locator('form').filter({ has: page.getByLabel(landingCopy.waitlist.label) }).first()
  const field = hero.getByLabel(landingCopy.waitlist.label)
  await hydrated(page, '#waitlist-hero')
  await hero.evaluate((form) => form.setAttribute('novalidate', ''))
  await field.fill('not-an-email-verify')
  const join = hero.getByRole('button', { name: landingCopy.waitlist.cta })
  await until('Turnstile token for the waitlist', async () => ((await join.isEnabled()) ? true : null))
  await join.click()
  const worker = await event('a Worker $exception', (e) => e.event === '$exception' && e.properties.source === 'server_function')
  const body = JSON.stringify(worker)
  expect(/"(filename|function)"/.test(body) && !body.includes('not-an-email-verify'), 'bad waitlist input: a Worker $exception (server_function) with stack frames and without the input', worker.properties.$exception_list)

  await field.fill(`waitlist+${Date.now()}@example.com`)
  await until('Turnstile token for the waitlist', async () => ((await join.isEnabled()) ? true : null))
  await join.click()
  const joined = await event('waitlist_form_succeeded', (e) => e.event === 'waitlist_form_succeeded')
  expect(joined.properties.source === 'hero', 'joining the waitlist captures waitlist_form_succeeded from the hero form', joined.properties.source)

  const email = `posthog+${Date.now()}@example.com`
  await page.goto(`${BASE}/signup`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('verify-posthog-password-1')
  const since = log.length
  await submitWhenTurnstileReady(page, 'Create account')
  await page.getByText('Check your email').waitFor()
  await page.getByLabel('Code').fill(await codeSentTo(() => log, email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.waitForURL(`${BASE}/onboarding/welcome`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByText('Screen 2 of', { exact: false }).waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Skip' }).click()
  await page.waitForURL(`${BASE}/onboarding/you`)
  const userId = (JSON.parse(execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--json', '--command', `select id from user where email = '${email}'`], { encoding: 'utf8' })) as { results: { id: string }[] }[])[0].results[0].id
  await event('an $identify with the new user id', (e) => e.event === '$identify' && distinct(e) === userId)
  expect(true, "sign-up identifies the browser as the user's Glendy id")

  await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill('Verify Private Name')
  await page.getByRole('radio', { name: /Myself/ }).check()
  await pickOption(page, 'How did you hear about Glendy?', 'Somewhere else')
  await page.getByLabel('Where? (optional)').fill('verify private detail')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill('Verify Private Brand')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/connect`)

  const FUNNEL = ['signup_code_sent', 'signed_up', 'welcome_screen_viewed', 'welcome_finished', 'onboarding_step_completed', 'onboarding_completed']
  const funnel = () => events.filter((e) => FUNNEL.includes(e.event))
  const has = (name: string, props: Record<string, unknown>) =>
    event(`${name} ${JSON.stringify(props)}`, (e) => e.event === name && distinct(e) === userId && Object.entries(props).every(([k, v]) => e.properties[k] === v))
  await event('signup_code_sent', (e) => e.event === 'signup_code_sent')
  await has('signed_up', { method: 'email' })
  expect(true, 'the code request is signup_code_sent, and the new account is signed_up (email) from the Worker')
  await has('welcome_screen_viewed', { screen: 'promise', screen_number: 1 })
  await has('welcome_screen_viewed', { screen: 'agent', screen_number: 2 })
  await has('welcome_finished', { outcome: 'skipped', screen: 'agent', screen_number: 2 })
  expect(true, "the welcome story's first two screens and the skip on the second all carry the user's id")
  await has('onboarding_step_completed', { step: 'you', use_case: 'creator', referral_source: 'other' })
  await has('onboarding_step_completed', { step: 'brand' })
  expect(true, 'About you and Your brand are onboarding_step_completed')

  await page.goto(`${BASE}/onboarding/brand`)
  await page.getByRole('button', { name: 'Not you? Log out' }).click()
  await page.waitForURL(`${BASE}/`)
  const after = await event('a $pageview after Log out', (e) => e.event === '$pageview' && e.properties.$current_url === `${BASE}/` && events.indexOf(e) > events.findIndex((x) => x.event === '$identify'))
  expect(distinct(after) !== userId, 'Log out goes back to an anonymous id', distinct(after))

  // Back in with the same account, to finish.
  await page.goto(`${BASE}/login`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('verify-posthog-password-1')
  await submitWhenTurnstileReady(page, 'Log in')
  await page.waitForURL(`${BASE}/onboarding/connect`)
  await page.getByRole('button', { name: 'Skip for now' }).click()
  await page.waitForURL(`${BASE}/mcp`)
  await has('onboarding_completed', {})
  expect(funnel().filter((e) => e.event === 'signed_up').length === 1, 'finishing sends onboarding_completed, and logging back in is not a second signed_up')
  const sentFunnel = JSON.stringify(funnel())
  expect(![email, 'Verify Private', 'verify private detail'].some((secret) => sentFunnel.includes(secret)), 'no email, name, brand name or free text in the funnel events')

  stopWorker()
  await page.context().close()
  await until('the Worker to stop', () => fetch(`${BASE}/`).then(() => null, () => true))
  await startWorker(false)
  const sent = requests
  page = await (await browser.newContext({ userAgent: UA })).newPage()
  await page.goto(`${BASE}/privacy`)
  await page.getByRole('link', { name: 'Terms of Service', exact: true }).click()
  await page.waitForURL(`${BASE}/terms`)
  await new Promise((r) => setTimeout(r, 2000))
  expect(requests === sent, 'with the PostHog variables blank, nothing reaches the receiver', requests - sent)
  console.log(`PASS: ${checks} checks`)
} catch (error) {
  console.error(`events: ${JSON.stringify(events.map((e) => e.event))}`)
  console.error(log.split('\n').slice(-30).join('\n'))
  throw error
} finally {
  await browser.close()
  stopWorker()
  receiver.close()
  restoreDevVarsAfterVerify()
}
