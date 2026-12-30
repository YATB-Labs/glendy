// What the verify scripts share: check reporting, polling, signing in, D1 and local R2 reads, screenshots.
import { createHash, randomBytes } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Locator, Page } from 'playwright-core'
import type { CarouselDoc } from '../src/lib/carousel-doc.ts'

type Slide = CarouselDoc['slides'][number]
/** The saved document as the journeys read it: they only ever place text layers. */
export type Doc = Omit<CarouselDoc, 'slides'> & { slides: (Omit<Slide, 'layers'> & { layers: Extract<Slide['layers'][number], { type: 'text' }>[] })[] }

let passed = 0
export const checksPassed = () => passed

type Timing = { name: string; start: number; checks: number; store: number; storeCalls: number; poll: number; sleep: number }
const timings: Timing[] = []
const current = () => timings.at(-1)

/** Starts a titled section of the journey; the timing table at the end splits wall time by section. */
export function section(name: string) {
  console.log(`\n${name}`)
  timings.push({ name, start: performance.now(), checks: passed, store: 0, storeCalls: 0, poll: 0, sleep: 0 })
}

/** Per section: wall seconds, checks, and the seconds spent reading D1 and R2, `until` polling and fixed sleeps. */
export function timingTable() {
  const end = performance.now()
  const s = (ms: number) => (ms / 1000).toFixed(1).padStart(6)
  const rows = timings.map((t, i) => {
    const wall = (timings[i + 1]?.start ?? end) - t.start
    const checks = (timings[i + 1]?.checks ?? passed) - t.checks
    return `${s(wall)} ${String(checks).padStart(4)} ${s(t.store)} (${String(t.storeCalls).padStart(3)}) ${s(t.poll)} ${s(t.sleep)}  ${t.name}`
  })
  return ['  wall checks  d1/r2(calls)  poll  sleep  section', ...rows].join('\n')
}

function timed<T>(run: () => T): T {
  const started = performance.now()
  try {
    return run()
  } finally {
    const t = current()
    if (t) {
      t.store += performance.now() - started
      t.storeCalls++
    }
  }
}

/** A fixed wait, counted in the timing table. Prefer `until` on real state. */
export async function sleep(ms: number) {
  await new Promise((r) => setTimeout(r, ms))
  const t = current()
  if (t) t.sleep += ms
}

export function ok(label: string) {
  passed++
  console.log(`  ✓ ${label}`)
}

export function expectEqual<T>(label: string, actual: T, expected: T) {
  if (actual !== expected) {
    throw new Error(`${label}\n    expected: ${JSON.stringify(expected)}\n    actual:   ${JSON.stringify(actual)}`)
  }
  ok(label)
}

export async function until<T>(what: string, fn: () => Promise<T | null> | T | null, timeoutMs = 20_000): Promise<T> {
  const started = performance.now()
  const deadline = Date.now() + timeoutMs
  try {
    while (Date.now() < deadline) {
      const value = await fn()
      if (value !== null) return value
      await new Promise((r) => setTimeout(r, 250))
    }
    throw new Error(`timed out waiting for ${what}`)
  } finally {
    const t = current()
    if (t) t.poll += performance.now() - started
  }
}

export { clock } from '../src/lib/format.ts'

/** The sign-in code sent to `email` after `since`, read from the dev server's log, where the Email Service binding writes it. */
export function codeSentTo(log: () => string, email: string, since: number) {
  const pattern = new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\s+Subject: Your sign-in code: (\\d{6})`, 'g')
  return until(`sign-in code to ${email}`, () => [...log().slice(since).matchAll(pattern)].at(-1)?.[1] ?? null)
}

/** The text of the newest email to `email` after `since` whose subject starts with `subject`. The log names the file that holds it. */
export const emailTo = (log: () => string, email: string, subject: string, since: number) =>
  until(`"${subject}" email to ${email}`, () => {
    const file = [...log().slice(since).matchAll(new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\s+Subject: ${subject}[^\\n]*\\s+Text: (\\S+)`, 'g'))].at(-1)?.[1]
    return file ? readFileSync(file, 'utf8') : null
  })

/** Clicks `button` once Turnstile has passed and enabled it. */
export async function submitWhenTurnstileReady(page: Page, button: string) {
  const submit = page.getByRole('button', { name: button, exact: true })
  await submit.waitFor()
  await until(`Turnstile token for "${button}"`, async () => ((await submit.isEnabled()) ? true : null))
  await submit.click()
}

/** The local Cloudflare state the dev server persists to: `vite dev` (vite.config.ts) and these reads must agree on it. */
export const state = () => process.env.VERIFY_STATE ?? '.wrangler/state'

/**
 * Opens the one SQLite file miniflare keeps for a binding, as `wrangler d1 execute --local` would, without spawning
 * wrangler (most of a second per call). The files are in WAL mode, so reads see what the Worker has committed.
 */
function bindingDb(kind: 'd1/miniflare-D1DatabaseObject' | 'r2/miniflare-R2BucketObject') {
  const dir = join(state(), 'v3', kind)
  const file = readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
  if (!file) throw new Error(`no local ${kind} database in ${dir}`)
  return new DatabaseSync(join(dir, file), { timeout: 10_000 })
}
let d1: DatabaseSync | undefined
let r2: DatabaseSync | undefined

export function d1Rows(sql: string) {
  return timed(() => (d1 ??= bindingDb('d1/miniflare-D1DatabaseObject')).prepare(sql).all() as Array<Record<string, unknown>>)
}

/** A local R2 object's bytes, from miniflare's object table and blob files; a multipart object joins its parts. */
export function r2Object(key: string) {
  return timed(() => {
    r2 ??= bindingDb('r2/miniflare-R2BucketObject')
    const object = r2.prepare('select blob_id as blob from _mf_objects where key = ?').get(key) as { blob: string | null } | undefined
    if (!object) throw new Error(`no local R2 object ${key}`)
    const blobs = object.blob
      ? [object.blob]
      : (r2.prepare('select blob_id as blob from _mf_multipart_parts where object_key = ? order by part_number').all(key) as { blob: string }[]).map((p) => p.blob)
    return Buffer.concat(blobs.map((blob) => readFileSync(join(state(), 'v3', 'r2', 'glendy-media', 'blobs', blob))))
  })
}

/** Every local R2 key under a prefix. */
export function r2Keys(prefix: string) {
  return timed(() => {
    r2 ??= bindingDb('r2/miniflare-R2BucketObject')
    const like = `${prefix.replace(/[\\%_]/g, '\\$&')}%`
    return (r2.prepare("select key from _mf_objects where key like ? escape '\\'").all(like) as { key: string }[]).map((r) => r.key)
  })
}

/** With VERIFY_SHOTS=<dir>, saves a full-page screenshot there, for PR descriptions and review. */
export async function shot(page: Page, name: string) {
  if (process.env.VERIFY_SHOTS) await page.screenshot({ path: `${process.env.VERIFY_SHOTS}/${name}.png`, fullPage: true })
}

/** After a failure: the page as it was, in VERIFY_SHOTS or the temp folder, and its path printed for the run's summary. */
export async function failureShot(page: Page | undefined) {
  if (!page || page.isClosed()) return
  const path = join(process.env.VERIFY_SHOTS ?? tmpdir(), `verify-failure-${Date.now()}.png`)
  await page.screenshot({ path, fullPage: true }).then(
    () => console.error(`failure screenshot to ${path}`),
    () => {},
  )
}

/** shot() at 1280px, and the 390x844 phone screen (`<name>-390`): a full-page capture tiles a fixed bottom sheet. */
export async function shots(page: Page, name: string) {
  if (!process.env.VERIFY_SHOTS) return
  await shot(page, name)
  const size = page.viewportSize()
  await page.setViewportSize({ width: 390, height: 844 })
  // Let the resized page paint, or the capture repeats stale tiles from the full-page shot.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${process.env.VERIFY_SHOTS}/${name}-390.png` })
  if (size) await page.setViewportSize(size)
}

/** Opens the `Picker` labelled `label` inside `scope` and chooses the option whose name starts with `option`. */
export async function pickOption(scope: Page | Locator, label: string, option: string) {
  const startsWith = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i')
  await scope.getByRole('combobox', { name: startsWith(label) }).click()
  await scope.getByRole('option', { name: startsWith(option) }).click()
}

/** Opens the slide shape panel, or the one in `scope`. */
export async function openSizes(scope: Page | Locator) {
  await scope.getByRole('button', { name: /^Slide shape/ }).click()
  const panel = scope.getByRole('dialog', { name: 'Slide shape' })
  await panel.getByRole('heading', { name: 'Ratio' }).waitFor()
  return panel
}

/** Resizes the open carousel to a preset ratio, such as `4:5`, in the editor's slide shape panel. */
export async function pickRatio(scope: Page | Locator, ratio: string) {
  const panel = await openSizes(scope)
  await panel.getByRole('button', { name: new RegExp(`^${ratio} `) }).click()
  await panel.getByRole('button', { name: 'Resize this carousel' }).click()
  await panel.waitFor({ state: 'hidden' })
}

/** The button of the app sidebar's account menu, whatever the app's language. The team menu is above the sections. */
export const ACCOUNT = 'aside > nav ~ * button[aria-haspopup=menu]:not([role])'

/** Picks a language, named in itself, from the app sidebar's account menu. */
export async function pickLanguage(page: Page, language: string) {
  await page.locator(ACCOUNT).click()
  await page.locator('aside [role=menuitem][aria-haspopup=menu]').click()
  await page.getByRole('menuitemradio', { name: language, exact: true }).click()
}

/** Logs out from the app sidebar's account menu, and lands on the home page. */
export async function logOutFromMenu(page: Page, base: string) {
  await hydrated(page, ACCOUNT)
  await page.locator(ACCOUNT).click()
  await page.locator('aside [role=menuitem]').last().click()
  await page.waitForURL(`${base}/`)
}

/** A new user's first screen is the welcome story (docs/onboarding-story.md). Waits for it and goes through the screens that are left, onto About you. */
export async function finishWelcomeStory(page: Page, base: string) {
  await page.waitForURL(`${base}/onboarding/welcome`)
  await hydrated(page, 'main button')
  const start = page.getByRole('button', { name: 'Get started' })
  while (!(await start.isVisible())) await page.getByRole('button', { name: 'Continue' }).click()
  await start.click()
  await page.waitForURL(`${base}/onboarding/you`)
}

/** Signs up a new user called `name` and finishes onboarding with an agent and no social account connected, ending on /mcp. `atWelcome` runs on the welcome story's first screen. */
export async function signUpAndOnboard(page: Page, base: string, log: () => string, name: string, atWelcome?: () => Promise<void>) {
  const email = `${name.toLowerCase().replaceAll(' ', '-')}+${Date.now()}@example.com`
  await page.goto(`${base}/signup`)
  await hydrated(page, 'input[name=email]')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('verify-password-123')
  const since = log().length
  await submitWhenTurnstileReady(page, 'Create account')
  await page.getByLabel('Code').fill(await codeSentTo(log, email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.waitForURL(`${base}/onboarding/welcome`)
  await atWelcome?.()
  await finishWelcomeStory(page, base)
  await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill(name)
  await page.getByRole('radio', { name: /Creators or brands I manage/ }).check()
  await pickOption(page, 'How did you hear about', 'A friend or colleague')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${base}/onboarding/brand`)
  await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill(`${name} Studio`)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${base}/onboarding/connect`)
  await page.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
  await finishWithAgent(page, base)
}

export type SignedInAgent = ((tool: string, args?: object) => Promise<Record<string, unknown>>) & { accessToken: string; refreshToken: string; clientId: string }

/** Connects an MCP agent the way a real one does: registers, has the user signed in on `page` click Allow, trades the code for a token, and initializes. Answers a function that calls a tool and returns its structured result. */
export async function signInAgent(page: Page, base: string, name = 'verify-agent'): Promise<SignedInAgent> {
  const post = async (path: string, body: object, token?: string) => {
    const res = await fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status} ${await res.text()}`)
    return (await res.json()) as Record<string, unknown>
  }
  const redirectUri = 'http://127.0.0.1:9999/cb'
  const { client_id } = (await post('/api/oauth/register', { client_name: name, redirect_uris: [redirectUri] })) as { client_id: string }
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const tab = await page.context().newPage()
  await tab.goto(`${base}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id, redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', scope: 'mcp offline_access', state: 'verify', resource: `${base}/api/mcp` })}`)
  await hydrated(tab, 'button')
  // Nothing listens on the agent's address: the request carries the code.
  const [callback] = await Promise.all([tab.waitForRequest((r) => r.url().startsWith(redirectUri)), tab.getByRole('button', { name: 'Allow' }).click()])
  await tab.close()
  const code = new URL(callback.url()).searchParams.get('code')
  const tokens = (await post('/api/oauth/token', { grant_type: 'authorization_code', code, client_id, redirect_uri: redirectUri, code_verifier: verifier, resource: `${base}/api/mcp` })) as {
    access_token: string
    refresh_token: string
  }
  const rpc = (method: string, params: object) => post('/api/mcp', { jsonrpc: '2.0', id: 1, method, params }, tokens.access_token)
  await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name, version: '1' } })
  const call = async (tool: string, args: object = {}) => {
    const { result } = (await rpc('tools/call', { name: tool, arguments: args })) as { result?: { structuredContent?: Record<string, unknown>; isError?: boolean } }
    if (!result || result.isError) throw new Error(`${tool} was refused: ${JSON.stringify(result?.structuredContent)}`)
    return result.structuredContent ?? {}
  }
  return Object.assign(call, {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    clientId: client_id,
  })
}

/** RFC 7009: revoke the access token, then the refresh token, as the production client did. */
export async function revokeAgentTokens(base: string, agent: Pick<SignedInAgent, 'accessToken' | 'refreshToken' | 'clientId'>) {
  for (const [token, hint] of [
    [agent.accessToken, 'access_token'],
    [agent.refreshToken, 'refresh_token'],
  ] as const) {
    const res = await fetch(`${base}/api/oauth/revoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ token, token_type_hint: hint, client_id: agent.clientId }),
    })
    if (res.status !== 200) throw new Error(`revoke: HTTP ${res.status}`)
  }
}

/** From the connect step's Continue: connects an agent on the last onboarding step, goes past the first-session prompt, and finishes on /mcp. */
export async function finishWithAgent(page: Page, base: string, { copy = false, recover = false }: { copy?: boolean; recover?: boolean } = {}) {
  const copyPrompt = async () => {
    if (!copy) return
    await hydrated(page, 'pre + div button')
    await page.getByRole('button', { name: 'Copy prompt' }).click()
  }
  await page.waitForURL(`${base}/onboarding/agent`)
  await copyPrompt()
  const call = await signInAgent(page, base)
  await call('verify_connection')
  await page.locator('main button:enabled, button:enabled').getByText('Continue', { exact: true }).click()
  await page.waitForURL(`${base}/onboarding/start`)
  await page.getByText("I'm new to glendy.").waitFor()
  if (recover) {
    await hydrated(page, 'pre + div button')
    await shots(page, 'onboarding-start-before-continue')
    await revokeAgentTokens(base, call)
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL(`${base}/onboarding/agent`)
    await page.getByText('Waiting for your agent to connect…').waitFor()
    await shots(page, 'onboarding-start-agent-gone')
    const again = await signInAgent(page, base)
    await again('verify_connection')
    await page.getByText('glendy is connected').waitFor({ timeout: 10_000 })
    await shots(page, 'onboarding-agent-reconnected')
    await page.locator('main button:enabled, button:enabled').getByText('Continue', { exact: true }).click()
    await page.waitForURL(`${base}/onboarding/start`)
    await page.getByText("I'm new to glendy.").waitFor()
  }
  await copyPrompt()
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${base}/mcp`)
  await page.getByRole('heading', { name: 'Connect an agent' }).waitFor()
  await shots(page, 'onboarding-mcp-finished')
}

/** Waits until React has hydrated `selector`; typing into SSR markup before that is lost. */
export async function hydrated(page: Page, selector: string) {
  await page.waitForFunction(
    (sel) => {
      const el = document.querySelector(sel)
      return !!el && Object.keys(el).some((key) => key.startsWith('__reactProps'))
    },
    selector,
  )
}
