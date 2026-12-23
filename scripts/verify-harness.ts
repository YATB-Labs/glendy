// What the verify scripts share: check reporting, polling, signing in, D1 and local R2 reads, screenshots.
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

/** A new user's first screen is the welcome story (docs/onboarding-story.md). Waits for it and skips it, onto About you. */
export async function skipWelcomeStory(page: Page, base: string) {
  await page.waitForURL(`${base}/onboarding/welcome`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: 'Skip' }).click()
  await page.waitForURL(`${base}/onboarding/you`)
}

/** Signs up a new user called `name` and finishes onboarding with no account connected, ending on /mcp. */
export async function signUpAndOnboard(page: Page, base: string, log: () => string, name: string) {
  const email = `${name.toLowerCase().replaceAll(' ', '-')}+${Date.now()}@example.com`
  await page.goto(`${base}/signup`)
  await hydrated(page, 'input[name=email]')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('verify-password-123')
  const since = log().length
  await submitWhenTurnstileReady(page, 'Create account')
  await page.getByLabel('Code').fill(await codeSentTo(log, email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await skipWelcomeStory(page, base)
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
  await page.waitForURL(`${base}/mcp`)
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
