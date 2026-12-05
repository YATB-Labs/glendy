// Live drafts against the real model on one video. It logs in with the code the dev server logs, converts the video
// once with every style picked in the Styles picker, recorded, so Glendy drafts a carousel per style at once, waits for
// each draft, exports its slides, and prints time, turns and Haiku 5.5 cost per carousel from the dev log.
// It spends real tokens. See .claude/skills/verify/features/carousels.md, "Live drafts".
//
// node scripts/live-draft.ts <dev log> <out dir> <email> <post id> <style title>[,<style title>...]
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { codeSentTo, d1Rows, submitWhenTurnstileReady, until } from './verify-harness.ts'

const [devLog, out, email, postId, styles] = process.argv.slice(2)
if (!styles) throw new Error('usage: node scripts/live-draft.ts <dev log> <out dir> <email> <post id> <style>[,<style>...]')
const BASE = 'http://localhost:3000'
const DRAFT_TIMEOUT = 20 * 60_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const log = () => readFileSync(devLog, 'utf8')
mkdirSync(out, { recursive: true })

/** One carousel's model use from the dev log's "Carousel draft turn" lines, priced at Haiku 5.5's card for prompts up
 * to 100K tokens: $0.10 / $0.50 per MTok in / out, cache reads 0.1x and 5-minute cache writes 1.25x the input rate. */
function usage(carouselId: string) {
  const turns = log()
    .split('Carousel draft turn {')
    .slice(1)
    .map((b) => b.slice(0, b.indexOf('\n}')))
    .filter((b) => b.includes(`carouselId: '${carouselId}'`))
  const n = (b: string, key: string) => Number(b.match(new RegExp(`${key}: (\\d+)`))?.[1] ?? 0)
  const t = { turns: turns.length, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }
  for (const b of turns) {
    const write = n(b, 'cacheWriteTokens')
    const read = n(b, 'cachedTokens')
    t.cacheWrite += write
    t.cacheRead += read
    t.input += n(b, 'promptTokens') - write - read
    t.output += n(b, 'completionTokens')
  }
  return { ...t, usd: +((t.input * 0.1 + t.cacheWrite * 0.125 + t.cacheRead * 0.01 + t.output * 0.5) / 1e6).toFixed(4) }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const session = join(out, 'session.json')
{
  const page = await (await browser.newContext()).newPage()
  await page.goto(`${BASE}/login`, { waitUntil: 'load' })
  const send = page.getByRole('button', { name: 'Email me a code', exact: true })
  // A click before hydration does nothing, so it clicks until the code form shows.
  await until('the code form', async () => {
    await page.getByRole('button', { name: 'Email me a login code instead' }).click({ timeout: 2000 }).catch(() => {})
    return (await send.isVisible()) ? true : null
  })
  await page.getByLabel('Email').fill(email)
  const since = log().length
  await submitWhenTurnstileReady(page, 'Email me a code')
  await page.getByLabel('Code').fill(await codeSentTo(log, email, since))
  await page.getByRole('button', { name: 'Log in' }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'))
  await page.context().storageState({ path: session })
  await page.context().close()
}

try {
  const titles = styles.split(',')
  const size = { width: 1440, height: 900 }
  const context = await browser.newContext({ storageState: session, viewport: size, recordVideo: { dir: out, size }, acceptDownloads: true })
  const page = await context.newPage()
  await page.goto(`${BASE}/carousels/new?post=${postId}`, { waitUntil: 'load' })
  const selected = page.getByRole('complementary', { name: 'Selected video' })
  const options = page.getByRole('listbox', { name: 'Styles' }).getByRole('option')
  await until('the Styles picker', async () => {
    await selected.getByRole('combobox', { name: /^Styles/ }).click({ timeout: 2000 }).catch(() => {})
    return (await options.count()) > 0 ? true : null
  })
  const listed = await options.evaluateAll((els) => els.map((e) => (e as HTMLElement).innerText.split('\n')[0].trim()))
  const missing = titles.filter((t) => !listed.includes(t))
  if (missing.length) throw new Error(`no style ${missing.map((t) => `"${t}"`).join(', ')} in ${listed.join(', ')}`)
  // The list stays open while it picks: the style picked for the creator goes, then each one asked for is added.
  for (const [i, title] of listed.entries()) {
    if (((await options.nth(i).getAttribute('aria-selected')) === 'true') !== titles.includes(title)) await options.nth(i).click()
  }
  await page.keyboard.press('Escape')
  await selected.getByRole('button', { name: titles.length > 1 ? `Convert to ${titles.length} carousels` : 'Convert to carousel' }).click()
  const started = Date.now()
  await page.waitForURL(/\/carousels\/[^/?]+$/, { timeout: 60_000 })
  const boardId = new URL(page.url()).pathname.split('/').at(-1)!
  console.log(`board ${boardId}`)
  // Glendy saves a task per carousel, each with the style it was asked for.
  const tasks = await until(
    'a task per style',
    () => {
      const rows = d1Rows(`select json_extract(input, '$.style') as style, carousel_id as carouselId from glendy_task where board_id = '${boardId}'`) as { style: string; carouselId: string }[]
      return rows.length >= titles.length ? rows : null
    },
    DRAFT_TIMEOUT,
  )
  const done = new Map<string, { status: string; seconds: number }>()
  let midBuild = false
  await until(
    'every draft',
    async () => {
      if (!midBuild && Date.now() - started > 90_000) {
        midBuild = true
        await page.screenshot({ path: join(out, 'mid-build.png') })
      }
      await sleep(5000)
      for (const { style, carouselId } of tasks) {
        const [row] = d1Rows(`select status from carousel where id = '${carouselId}'`)
        if (done.has(carouselId) || !row || row.status === 'generating') continue
        done.set(carouselId, { status: String(row.status), seconds: Math.round((Date.now() - started) / 1000) })
        console.log(`${style}: ${String(row.status)} in ${done.get(carouselId)!.seconds}s`)
      }
      return done.size === tasks.length ? true : null
    },
    DRAFT_TIMEOUT,
  )
  await page.screenshot({ path: join(out, 'board.png') })
  const results = []
  for (const { style, carouselId } of tasks) {
    const dir = join(out, style)
    mkdirSync(dir, { recursive: true })
    await page.goto(`${BASE}/carousels/${boardId}/${carouselId}`, { waitUntil: 'load' })
    await sleep(4000)
    await page.screenshot({ path: join(dir, 'editor.png') })
    const { status, seconds } = done.get(carouselId)!
    if (status === 'draft') {
      await page.getByRole('button', { name: 'Export', exact: true }).click()
      const download = page.waitForEvent('download', { timeout: 180_000 })
      await page.getByRole('dialog').getByRole('button', { name: 'Export and download' }).click()
      await (await download).saveAs(join(dir, 'slides.zip'))
      execFileSync('unzip', ['-o', '-q', join(dir, 'slides.zip'), '-d', join(dir, 'slides')])
    }
    results.push({ style, carouselId, status, seconds, ...usage(carouselId) })
  }
  await context.close()
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2))
  console.table(results)
} finally {
  await browser.close()
  execFileSync('rm', ['-f', session])
}
