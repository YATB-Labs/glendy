// Drives /dev/calendar-concepts in installed Chrome: every concept, both paths, agent on and off, desktop and phone.
// Usage: BASE=http://localhost:3177 node .pr-artifacts/drive.ts <out-dir>
import { mkdirSync, renameSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
const BASE = process.env.BASE ?? 'http://localhost:3177'
const OUT = process.argv[2]
mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
let failed = 0
const must = (ok: boolean, what: string) => { console.log(`${ok ? '✓' : '✗'} ${what}`); if (!ok) failed++ }
const day = (page: Page, label: string) => page.getByRole('region', { name: label, exact: true })
const beat = (page: Page) => page.waitForTimeout(700)
type Flow = { name: string; concept: number; agent: 'on' | 'off'; phone?: true; run: (page: Page, shot: (n: string) => Promise<void>) => Promise<void> }
const planned = (page: Page, date: string) => page.getByText(`Planned for ${date}`).first().waitFor()
async function shareHas(page: Page, value: string, what: string) {
  await page.getByRole('button', { name: 'Share' }).click()
  must((await page.locator('input[type=datetime-local]').inputValue()) === value, what)
}
const prompt = async (page: Page, has: string, what: string) => {
  await page.getByRole('button', { name: 'Show all' }).click()
  const text = await page.locator('pre').innerText()
  must(text.includes(has) && text.includes('convert_post'), what)
}
const flows: Flow[] = [
  { name: '1-menu-scratch', concept: 1, agent: 'off', run: async (page, shot) => {
    await day(page, 'Tuesday, Jan 19').getByRole('button', { name: 'New post on this day' }).click()
    await page.getByRole('button', { name: 'Create from scratch' }).waitFor(); await beat(page)
    await shot('menu')
    await page.getByRole('button', { name: 'Create from scratch' }).click()
    await planned(page, 'Tue, Jan 19'); await beat(page)
    await shareHas(page, '2027-01-19T09:00', 'concept 1 scratch: the Share sheet opens on Jan 19, 9:00')
    await beat(page); await shot('share')
  } },
  { name: '1-menu-video', concept: 1, agent: 'off', run: async (page, shot) => {
    await day(page, 'Tuesday, Jan 19').getByRole('button', { name: 'New post on this day' }).click(); await beat(page)
    await page.getByRole('button', { name: 'Convert a video' }).click()
    await planned(page, 'Tue, Jan 19')
    await page.getByRole('button', { name: /pantry staples I/ }).click(); await beat(page)
    await shot('picker')
    await page.getByRole('button', { name: 'Convert to carousel' }).click()
    await prompt(page, 'planned this carousel for 2027-01-19', 'concept 1 video, agent off: the hand-off prompt names the day'); await beat(page)
    await shot('handoff')
  } },
  { name: '1-menu-agent-on', concept: 1, agent: 'on', run: async (page, shot) => {
    await page.getByRole('button', { name: '+ New', exact: true }).click(); await beat(page)
    await page.getByRole('button', { name: 'Create from scratch' }).click()
    await page.getByRole('button', { name: 'Start blank' }).waitFor(); await beat(page); await shot('scratch')
    await page.keyboard.press('Escape')
    await day(page, 'Tuesday, Jan 19').getByRole('button', { name: 'New post on this day' }).click()
    await page.getByRole('button', { name: 'Convert a video' }).click()
    await page.getByRole('button', { name: /pantry staples I/ }).click(); await beat(page); await shot('picker')
    await page.getByRole('button', { name: 'Convert to carousel' }).click()
    await page.getByText('Getting video ready').waitFor(); await planned(page, 'Tue, Jan 19')
    must(true, 'concept 1 video, agent on: Convert opens the board with the day'); await beat(page); await shot('board')
  } },
  { name: '1-menu-phone', concept: 1, agent: 'off', phone: true, run: async (page, shot) => {
    await page.getByRole('tab', { name: 'Thursday, Jan 14' }).click()
    await page.getByRole('button', { name: '+ New on Thu, Jan 14' }).click(); await beat(page); await shot('menu')
    await page.getByRole('button', { name: 'Convert a video' }).click()
    await page.getByRole('button', { name: /pantry staples I/ }).click(); await beat(page); await shot('picker')
    await page.getByRole('button', { name: 'Convert to carousel' }).click(); await beat(page); await shot('handoff')
    must(true, 'concept 1 phone: day, menu, picker, hand-off')
  } },
  { name: '2-sheet-scratch', concept: 2, agent: 'off', run: async (page, shot) => {
    await page.getByRole('button', { name: 'New carousel' }).click()
    await page.getByLabel('Day', { exact: true }).fill('2027-01-19')
    await page.getByRole('tab', { name: 'From scratch' }).click(); await beat(page); await shot('sheet')
    await page.getByRole('button', { name: 'Start blank' }).click(); await planned(page, 'Tue, Jan 19'); await beat(page)
    await page.getByRole('button', { name: 'Content calendar' }).click()
    await day(page, 'Tuesday, Jan 19').getByText('Untitled carousel').waitFor()
    must(true, 'concept 2 scratch: board, then a planned card on Jan 19'); await beat(page); await shot('calendar')
  } },
  { name: '2-sheet-video', concept: 2, agent: 'off', run: async (page, shot) => {
    await page.getByRole('button', { name: 'New carousel' }).click()
    await page.getByLabel('Day', { exact: true }).fill('2027-01-19'); await beat(page); await shot('sheet')
    await page.getByRole('button', { name: /pantry staples I/ }).click(); await beat(page); await shot('handoff')
    await page.getByRole('button', { name: 'Copy prompt' }).click(); await beat(page)
    await page.getByRole('button', { name: 'Close' }).click()
    await day(page, 'Tuesday, Jan 19').getByText('Waiting for your agent').waitFor()
    must(true, 'concept 2 video, agent off: copying the prompt leaves a waiting card on Jan 19'); await beat(page); await shot('calendar')
  } },
  { name: '2-sheet-agent-on', concept: 2, agent: 'on', run: async (page, shot) => {
    await page.getByRole('button', { name: 'New carousel' }).click()
    await page.getByLabel('Day', { exact: true }).fill('2027-01-19')
    await page.getByRole('button', { name: /pantry staples I/ }).click(); await beat(page); await shot('video')
    await page.getByRole('button', { name: 'Convert to carousel' }).click()
    await day(page, 'Tuesday, Jan 19').getByText('Getting video ready').waitFor()
    must(true, 'concept 2 video, agent on: Convert stays on the calendar, with a card on Jan 19'); await beat(page); await shot('calendar')
  } },
  { name: '2-sheet-phone', concept: 2, agent: 'off', phone: true, run: async (page, shot) => {
    await beat(page); await shot('calendar')
    await page.getByRole('button', { name: 'New carousel' }).click(); await page.getByLabel('Day', { exact: true }).fill('2027-01-14'); await beat(page); await shot('sheet')
    await page.getByRole('button', { name: /pantry staples I/ }).click(); await beat(page); await shot('handoff')
    must(true, 'concept 2 phone: sheet, video, hand-off')
  } },
  { name: '3-drag-scratch', concept: 3, agent: 'off', run: async (page, shot) => {
    await page.getByRole('button', { name: 'Blank carousel' }).click(); await beat(page); await shot('held')
    await page.getByRole('button', { name: 'Place here, Tue, Jan 19' }).click()
    const card = day(page, 'Tuesday, Jan 19').getByText('Untitled carousel'); await card.waitFor()
    must(true, 'concept 3 scratch: press the tile, then the day (no drag needed)'); await beat(page)
    await card.dragTo(day(page, 'Friday, Jan 22'))
    await day(page, 'Friday, Jan 22').getByText('Untitled carousel').waitFor()
    must((await day(page, 'Tuesday, Jan 19').getByText('Untitled carousel').count()) === 0, 'concept 3: dragging the planned card moves it to Jan 22'); await beat(page); await shot('moved')
  } },
  { name: '3-drag-video', concept: 3, agent: 'off', run: async (page, shot) => {
    const from = (await page.getByRole('button', { name: /pantry staples I/ }).boundingBox())!
    const to = (await day(page, 'Tuesday, Jan 19').boundingBox())!
    await page.mouse.move(from.x + 40, from.y + 60); await page.mouse.down()
    await page.mouse.move(to.x + 60, to.y + 70, { steps: 25 }); await beat(page); await shot('dragging')
    await page.mouse.up(); await planned(page, 'Tue, Jan 19'); await beat(page); await shot('dropped')
    await prompt(page, 'planned this carousel for 2027-01-19', 'concept 3 video, agent off: a real drag onto Jan 19 opens the prompt for that day')
    await page.getByRole('button', { name: 'Copy prompt' }).click(); await page.getByRole('button', { name: 'Close' }).click()
    await day(page, 'Tuesday, Jan 19').getByText('Waiting for your agent').waitFor(); await beat(page); await shot('calendar')
  } },
  { name: '3-drag-agent-on', concept: 3, agent: 'on', run: async (page, shot) => {
    await page.getByRole('button', { name: /pantry staples I/ }).dragTo(day(page, 'Tuesday, Jan 19'))
    await page.getByRole('button', { name: 'Convert to carousel' }).waitFor(); await beat(page); await shot('dropped')
    await page.getByRole('button', { name: 'Convert to carousel' }).click()
    await day(page, 'Tuesday, Jan 19').getByText('Getting video ready').waitFor()
    must(true, 'concept 3 video, agent on: Convert leaves a card on Jan 19')
  } },
  { name: '3-drag-phone', concept: 3, agent: 'off', phone: true, run: async (page, shot) => {
    await page.getByRole('tab', { name: 'Thursday, Jan 14' }).click(); await beat(page); await shot('tray')
    await page.locator('main').getByRole('button', { name: /pantry staples I/ }).click(); await planned(page, 'Thu, Jan 14'); await beat(page); await shot('handoff')
    must(true, 'concept 3 phone: tapping a tile plans it on the picked day')
  } },
]
async function drive(f: Flow) {
  const size = f.phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }
  const context = await browser.newContext({ viewport: size, locale: 'en-US', timezoneId: 'America/New_York', permissions: ['clipboard-write', 'clipboard-read'], recordVideo: { dir: `${OUT}/raw`, size } })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const server: string[] = []
  page.on('pageerror', (e) => must(false, `${f.name}: page error ${e.message}`))
  page.on('console', (m) => m.type() === 'error' && console.log(`  console ${f.name}: ${m.text().slice(0, 300)}`))
  try {
    await page.goto(`${BASE}/dev/calendar-concepts?concept=${f.concept}&agent=${f.agent}`)
    await page.getByRole('heading', { name: 'Content calendar' }).waitFor({ timeout: 40000 }); await beat(page)
    page.on('request', (r) => r.url().includes('_serverFn') && server.push(r.url()))
    await f.run(page, async (n) => void (await page.screenshot({ path: `${OUT}/${f.name}-${n}.png` })))
    must(server.length === 0, `${f.name}: no server function called`)
  } catch (e) {
    must(false, `${f.name}: ${(e as Error).message.slice(0, 600)}`)
    await page.screenshot({ path: `${OUT}/FAIL-${f.name}.png` })
  }
  const video = page.video()
  await context.close()
  renameSync(await video!.path(), `${OUT}/raw/${f.name}.webm`)
}
const only = process.argv[3]
const queue = flows.filter((f) => !only || f.name.includes(only))
await Promise.all(Array.from({ length: 4 }, async () => { for (let f; (f = queue.shift()); ) await drive(f) }))
await browser.close()
console.log(failed ? `${failed} failed` : 'all passed')
process.exit(failed ? 1 : 0)
