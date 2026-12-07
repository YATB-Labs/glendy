// What the verify scripts share: check reporting, polling, signing in, D1 and local R2 reads, screenshots.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import type { Locator, Page } from 'playwright-core'
import type { CarouselDoc } from '../src/lib/carousel-doc.ts'

type Slide = CarouselDoc['slides'][number]
/** The saved document as the journeys read it: they only ever place text layers. */
export type Doc = Omit<CarouselDoc, 'slides'> & { slides: (Omit<Slide, 'layers'> & { layers: Extract<Slide['layers'][number], { type: 'text' }>[] })[] }

let passed = 0
export const checksPassed = () => passed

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
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await fn()
    if (value !== null) return value
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`timed out waiting for ${what}`)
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

/**
 * SQL for a carousel's document as JSON text, assembled from its slot and slide rows as the server does
 * (src/server/carousel/slides.ts): `select ${CAROUSEL_DOC} as doc from carousel where …`.
 */
export const CAROUSEL_DOC = `json_object('v', 1, 'title', carousel.title, 'aspect', carousel.aspect, 'slides', json((select json_group_array(json(x.slide)) from
  (select json_object('id', s.id, 'layers', json(s.content)) as slide from carousel_slot t join carousel_slide s on s.carousel_id = t.carousel_id and s.slot_id = t.id and s.selected = 1
   where t.carousel_id = carousel.id order by t.position) x)))`

export function d1Rows(sql: string) {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--json', '--command', sql], {
    encoding: 'utf8',
  })
  return JSON.parse(out)[0].results as Array<Record<string, unknown>>
}

export function r2Object(key: string) {
  // Real videos run to tens of MB; the 1 MB default buffer fails with ENOBUFS.
  return execFileSync('npx', ['wrangler', 'r2', 'object', 'get', `glendy-media/${key}`, '--local', '--pipe'], { maxBuffer: 256 * 1024 ** 2 })
}

/** Every local R2 key under a prefix. wrangler cannot list, so read miniflare's object table; `_` and `%` are escaped. */
export function r2Keys(prefix: string) {
  const dir = '.wrangler/state/v3/r2/miniflare-R2BucketObject'
  const file = readdirSync(dir).find((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite')
  if (!file) throw new Error(`no local R2 object table in ${dir}`)
  const like = `${prefix.replace(/[\\%_]/g, '\\$&').replaceAll("'", "''")}%`
  // Not -readonly: the table is in WAL mode, and once workerd closes it there is no -shm file, which a read-only open cannot create.
  const out = execFileSync('sqlite3', ['-json', `${dir}/${file}`, `select key from _mf_objects where key like '${like}' escape '\\'`], { encoding: 'utf8' })
  return out.trim() ? (JSON.parse(out) as { key: string }[]).map((r) => r.key) : []
}

/** With VERIFY_SHOTS=<dir>, saves a full-page screenshot there, for PR descriptions and review. */
export async function shot(page: Page, name: string) {
  if (process.env.VERIFY_SHOTS) await page.screenshot({ path: `${process.env.VERIFY_SHOTS}/${name}.png`, fullPage: true })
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
