// PostHog end to end against a local capture receiver, on a fresh local Worker (port 3150, VERIFY_PORT to change):
// pageviews and Web Vitals with the query and fragment stripped but the UTM tags and referring domain kept, page leaves,
// identify on sign-up, the onboarding funnel's events in order
// (docs/onboarding-funnel.md), an anonymous id after Log out, a browser $exception, one scrubbed Worker $exception for each
// real crash (a server function, a request, Better Auth, cron, an MCP tool, a Workflow step that ran out of retries) and
// none for a refusal, and nothing sent with the PostHog variables blank.
// The crashes are real: a table each path reads is renamed away for the call. posthog-js drops headless Chrome as a bot, so
// Chrome runs without the AutomationControlled flag and with a desktop user agent, set at launch: a page's own is gone as
// it unloads, and $pageleave with it. Exits non-zero at the first failed check.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chromium, type Page } from 'playwright-core'
import { exceptions, startReceiver, type Event } from './posthog-receiver.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { codeSentTo, d1Rows, finishWelcomeStory, finishWithAgent, hydrated, pickOption, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3150'}`
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
// No AI server answers here. The usual port may belong to another verify run's fake one, and then `describe` never fails.
installFakeDevVarsForVerify(BASE, { AI_GATEWAY_BASE_URL: 'http://localhost:1' })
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

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-blink-features=AutomationControlled', `--user-agent=${UA}`] })
let page: Page | undefined
try {
  await startWorker(true)
  page = await (await browser.newContext()).newPage()

  const utm = { utm_source: 'verify-yt', utm_medium: 'video', utm_campaign: 'launch', utm_content: 'bio', utm_term: 'carousels' }
  await page.goto(`${BASE}/privacy?${new URLSearchParams({ ...utm, test: 'discard' })}#technical`, { referer: 'https://www.youtube.com/watch?v=discard' })
  const privacy = await event('a $pageview of /privacy', (e) => e.event === '$pageview' && String(e.properties.$current_url).includes('/privacy'))
  expect(privacy.properties.$current_url === `${BASE}/privacy`, '$pageview of /privacy without its query and fragment', privacy.properties.$current_url)
  const attribution = Object.entries({ ...utm, $referring_domain: 'www.youtube.com' }).flatMap(([k, v]) => [[k, v], [`$session_entry_${k.replace('$', '')}`, v]])
  expect(attribution.every(([k, v]) => privacy.properties[k] === v), 'its UTM tags and referring domain, on the event and as the session entry', privacy.properties)
  // posthog-js sends what it has 5 seconds after the first metric.
  const vitals = await event('a $web_vitals', (e) => e.event === '$web_vitals')
  const fcp = vitals.properties.$web_vitals_FCP_event as Record<string, unknown> | undefined
  expect(Number(vitals.properties.$web_vitals_FCP_value) > 0 && fcp?.$current_url === `${BASE}/privacy`, '$web_vitals with FCP, and no query or fragment in the URL nested in it', vitals.properties)
  await page.getByRole('link', { name: 'Terms of Service', exact: true }).click()
  await event('a $pageview of /terms', (e) => e.event === '$pageview' && e.properties.$current_url === `${BASE}/terms`)
  expect(events.filter((e) => e.event === '$pageview').length === 2, 'one $pageview per route: /privacy, then /terms')

  await page.evaluate(() => setTimeout(() => { throw new Error('verify-posthog browser error') }))
  const thrown = await event('a browser $exception', (e) => e.event === '$exception' && JSON.stringify(e.properties).includes('verify-posthog browser error'))
  expect(Boolean(thrown), 'a thrown browser error is a $exception')

  await page.goto(`${BASE}/`)
  await event('a $pageleave of /terms', (e) => e.event === '$pageleave' && e.properties.$current_url === `${BASE}/terms`)
  await event('a $web_vitals with LCP and CLS', (e) => e.event === '$web_vitals' && '$web_vitals_CLS_value' in e.properties)
  expect(true, 'leaving the site sends $pageleave and the rest of the Web Vitals')
  const leaks = events.flatMap((e) => JSON.stringify(e).match(/"[^"]*":"[^"]*(discard|technical)[^"]*"/g) ?? [])
  expect(leaks.length === 0, 'the query and fragment are in no event', leaks)
  // A server function's bad input, sent from the page the way its client stub would: vite dev serves the module.
  const refused = await page.evaluate(async () => {
    const passwords = '/src/server/password-functions.ts'
    const { saveFirstPassword } = (await import(/* @vite-ignore */ passwords)) as { saveFirstPassword: (a: { data: { newPassword: string } }) => Promise<unknown> }
    return saveFirstPassword({ data: { newPassword: 'pw-verify' } }).then(() => false, () => true)
  })
  await new Promise((r) => setTimeout(r, 1500))
  expect(refused && serverExceptions().length === 0, 'bad input to a server function is refused without an $exception')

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
  await finishWelcomeStory(page, BASE)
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
  // Starts the library analysis Workflow with no AI server to reach: `describe` fails, is retried after 10, 20 and 40 seconds,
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

  const FUNNEL = ['signup_code_sent', 'signed_up', 'welcome_screen_viewed', 'welcome_finished', 'onboarding_step_completed', 'onboarding_prompt_copied', 'mcp_client_verified', 'onboarding_completed']
  const funnel = () => events.filter((e) => FUNNEL.includes(e.event))
  const has = (name: string, props: Record<string, unknown>) =>
    event(`${name} ${JSON.stringify(props)}`, (e) => e.event === name && distinct(e) === userId && Object.entries(props).every(([k, v]) => e.properties[k] === v))
  await event('signup_code_sent', (e) => e.event === 'signup_code_sent')
  await has('signed_up', { method: 'email' })
  expect(true, 'the code request is signup_code_sent, and the new account is signed_up (email) from the Worker')
  await has('welcome_screen_viewed', { screen: 'promise', screen_number: 1 })
  await has('welcome_screen_viewed', { screen: 'agent', screen_number: 2 })
  await has('welcome_finished', { outcome: 'completed' })
  expect(true, "the welcome story's first two screens and its finish all carry the user's id")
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
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE })
  await finishWithAgent(page, BASE, { copy: true })
  await has('onboarding_prompt_copied', { prompt: 'connect' })
  await has('mcp_client_verified', { client_name: 'other', during_onboarding: true })
  await has('onboarding_prompt_copied', { prompt: 'first_session' })
  expect(funnel().filter((e) => e.event === 'mcp_client_verified').length === 1, 'both prompts copied are onboarding_prompt_copied, and the agent that proved its connection is one mcp_client_verified')
  await has('onboarding_completed', {})
  expect(funnel().filter((e) => e.event === 'signed_up').length === 1, 'finishing sends onboarding_completed, and logging back in is not a second signed_up')
  const sentFunnel = JSON.stringify(funnel())
  expect(![email, 'Verify Private', 'verify private detail'].some((secret) => sentFunnel.includes(secret)), 'no email, name, brand name or free text in the funnel events')

  await page.goto(`${BASE}/privacy`, { waitUntil: 'networkidle' }) // It preloads /mcp, which reads the table too.
  await without('mcp_oauth_grant', async () => {
    await page!.evaluate(async () => {
      const mcp = '/src/server/mcp/functions.ts'
      const { fetchConnectedAgents } = (await import(/* @vite-ignore */ mcp)) as { fetchConnectedAgents: () => Promise<unknown> }
      await fetchConnectedAgents().catch(() => undefined)
    })
    await crash('a server function that lost its table', 'server_function')
  })
  const CRON = '*/5 * * * *'
  const cron = () => fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent(CRON)}`)
  await without('agent_call_free_weekly_usage', async () => {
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
  expect(!['pw-verify', email, token, sha256(token), 'no such table', 'select ', 'insert into'].some((secret) => reports.toLowerCase().includes(secret.toLowerCase())), 'no email, token, SQL or database message in any Worker $exception')

  stopWorker()
  await page.close()
  await until('the Worker to stop', () => fetch(`${BASE}/`).then(() => null, () => true))
  await startWorker(false)
  const sent = receiver.seen.requests
  page = await browser.newPage()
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
