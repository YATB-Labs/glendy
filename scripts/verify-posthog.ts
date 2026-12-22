// PostHog end to end against a local capture receiver, on a fresh local Worker (port 3150, VERIFY_PORT to change):
// pageviews with the query and fragment stripped, waitlist_form_succeeded, identify on sign-up, the onboarding funnel's events in
// order (docs/onboarding-funnel.md), an anonymous id after Log out, a browser $exception, one scrubbed Worker $exception for each real crash (a server function, a request, cron, an MCP tool, a
// Workflow step that ran out of retries) and none for a refusal, and nothing sent with the PostHog variables blank.
// The crashes are real: a table each path reads is renamed away for the call. posthog-js drops headless Chrome as a bot, so
// Chrome runs with a desktop user agent and without the AutomationControlled flag. Exits non-zero at the first failed check.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chromium, type Page } from 'playwright-core'
import { landingCopy } from '../src/lib/site.ts'
import { exceptions, startReceiver, type Event } from './posthog-receiver.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { codeSentTo, d1Rows, hydrated, pickOption, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3150'}`
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
installFakeDevVarsForVerify(BASE)
const stateDir = (process.env.VERIFY_STATE ??= freshState(Date.now()))

const receiver = await startReceiver()
const { events } = receiver

let log = ''
let server: ReturnType<typeof spawn> | undefined
async function startWorker(posthog: boolean) {
  log = ''
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir, VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: posthog ? 'phc_local_receiver_only' : '', VITE_PUBLIC_POSTHOG_HOST: posthog ? receiver.url : '' },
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

/** Runs `work` with `table` missing, so whatever reads it crashes for real. */
async function without(table: string, work: () => Promise<void>) {
  d1Rows(`ALTER TABLE ${table} RENAME TO ${table}_gone`)
  try {
    await work()
  } finally {
    d1Rows(`ALTER TABLE ${table}_gone RENAME TO ${table}`)
  }
}

const serverExceptions = () => events.filter((e) => e.event === '$exception' && e.properties.source)
/** Waits for the one Worker $exception from `source` and checks its frames and that no message is in it. */
async function crash(what: string, source: string, properties: Record<string, string> = {}, { timeoutMs, frames = 'src/' }: { timeoutMs?: number; frames?: string } = {}) {
  const found = () => serverExceptions().filter((e) => Object.entries({ source, ...properties }).every(([k, v]) => e.properties[k] === v))
  await until(`${what} to reach PostHog`, () => found()[0] ?? null, timeoutMs)
  await new Promise((r) => setTimeout(r, 1500)) // Time for a duplicate to arrive.
  const [first, ...more] = found()
  const list = exceptions(first)
  expect(
    more.length === 0 && list.every((e) => e.value === e.type) && list[0].stacktrace!.frames.some((f) => f.filename.includes(`/${frames}`)),
    `${what} is one $exception from ${source}, with frames in ${frames} and no message`,
    { count: more.length + 1, types: list.map((e) => [e.type, e.value]), top: list[0].stacktrace?.frames.at(-1) },
  )
}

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
  // The refusal reaches the form before the crash below, whose event would come after it.
  await hero.getByRole('alert').waitFor()
  const refused = serverExceptions().length

  const crashEmail = `waitlist-crash+${Date.now()}@example.com`
  await without('waitlist', async () => {
    await field.fill(crashEmail)
    await until('Turnstile token for the waitlist', async () => ((await join.isEnabled()) ? true : null))
    await join.click()
    await crash('a server function that lost its table', 'server_function')
  })
  expect(refused === 0, 'bad waitlist input is refused without an $exception')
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
  const userId = String(d1Rows(`select id from user where email = '${email}'`)[0].id)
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

  const token = `glendy_at_${randomBytes(24).toString('hex')}`
  const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
  const later = Date.now() + 3600_000
  d1Rows(`INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('ph_client', 'Verify', '["http://127.0.0.1:9999/cb"]')`)
  d1Rows(`INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at)
      VALUES ('ph_grant', '${userId}', 'ph_client', '127.0.0.1:9999', 'mcp', '${BASE}/api/mcp', '${sha256(token)}', ${later}, '${sha256(`rt_${token}`)}', ${later})`)
  const tool = async (name: string, args: Record<string, unknown>) => {
    const res = await fetch(`${BASE}/api/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'mcp-protocol-version': '2025-11-25' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { context: 'verify', ...args } } }),
    })
    return { status: res.status, answer: res.ok ? ((await res.json()) as { result: { structuredContent: Record<string, unknown> } }).result.structuredContent : null }
  }
  const brandId = d1Rows(`SELECT id FROM brand WHERE owner_user_id = '${userId}'`)[0].id
  // Starts the library analysis Workflow with no AI server running: `describe` fails, is retried after 10, 20 and 40 seconds,
  // then gives up. The other checks run meanwhile.
  const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const analyses = `${BASE}/cdn-cgi/local/explorer/api/workflows/glendy-asset-analyze/instances`
  const running = async () => ((await (await fetch(analyses)).json()) as { result: { id: string }[] }).result.map((i) => i.id)
  const upload = async (name: string) => {
    const { answer } = await tool('upload_media', { brandId, dataBase64: PIXEL, name })
    if (!answer || answer.error) throw new Error(`upload_media: ${JSON.stringify(answer)}`)
  }
  await upload('stopped')
  // One is stopped between two attempts, as deleting a carousel stops its Workflow. That is not a failure.
  const [stopped] = await until('the first analysis', async () => ((await running()).length ? await running() : null))
  await new Promise((r) => setTimeout(r, 3000))
  const terminated = await fetch(`${analyses}/${stopped}/status`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"status":"terminate"}' })
  expect(terminated.ok, 'a Workflow is stopped while its step waits to retry', await terminated.text())
  await upload('failing')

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
  await hydrated(page, 'input[name=brandName]')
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

  await page.goto('about:blank') // An open page would crash on the missing tables too.
  const CRON = '*/5 * * * *'
  const cron = () => fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(CRON)}`)
  await without('mcp_weekly_usage', async () => {
    await cron()
    await crash('a cron job that lost its table', 'cron', { cron: CRON })
  })

  const refusals = [await tool('get_style', { styleId: 'missing' }), await tool('list_styles', { brandId: 42 })].map((r) => r.answer?.error)
  await until('both refused calls in MCP Analytics', () => (events.filter((e) => e.event === '$mcp_tool_call' && e.properties.$mcp_is_error === true).length === 2 ? true : null))
  expect(refusals.join() === 'not_found,invalid_input' && !serverExceptions().some((e) => e.properties.source === 'mcp_tool') && !events.some((e) => e.event === '$exception' && !e.properties.source && e.properties.$lib === 'posthog-node-mcp'), 'refused MCP calls (not_found, invalid_input) are $mcp_tool_call errors without an $exception', refusals)

  await without('carousel', async () => {
    const { answer } = await tool('list_carousels', { brandId })
    expect(answer?.error === 'internal_error', 'an MCP tool that crashes still answers internal_error', answer)
    await crash('an MCP tool that lost its table', 'mcp_tool', { tool: 'list_carousels' })
  })

  const auth = async () => (await page!.request.get(`${BASE}/api/auth/get-session?disableCookieCache=true`)).status()
  expect((await auth()) === 200, 'the session is still good')
  await without('mcp_oauth_grant', async () => {
    const { status } = await tool('list_brands', {})
    expect(status === 500, 'a request that crashes outside a tool answers 500', status)
    await crash('a request that lost its table', 'worker')
  })
  await without('session', async () => {
    expect((await auth()) === 500, 'a crash inside Better Auth answers 500')
    await crash('an auth request that lost its table', 'worker', { route: 'auth' }, { frames: 'node_modules/drizzle-orm/' }) // Better Auth's own query.
  })

  await crash('a Workflow step that failed four times', 'workflow', { step: 'describe' }, { timeoutMs: 150_000 })

  const reports = JSON.stringify(serverExceptions())
  expect(serverExceptions().length === 6, 'the six crashes are the only Worker $exceptions', serverExceptions().map((e) => e.properties.source))
  expect(![crashEmail, email, token, sha256(token), 'no such table', 'select ', 'insert into'].some((secret) => reports.toLowerCase().includes(secret.toLowerCase())), 'no email, token, SQL or database message in any Worker $exception')

  stopWorker()
  await page.context().close()
  await until('the Worker to stop', () => fetch(`${BASE}/`).then(() => null, () => true))
  await startWorker(false)
  const sent = receiver.seen.requests
  page = await (await browser.newContext({ userAgent: UA })).newPage()
  await page.goto(`${BASE}/privacy`)
  await page.getByRole('link', { name: 'Terms of Service', exact: true }).click()
  await page.waitForURL(`${BASE}/terms`)
  await new Promise((r) => setTimeout(r, 2000))
  expect(receiver.seen.requests === sent, 'with the PostHog variables blank, nothing reaches the receiver', receiver.seen.requests - sent)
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
