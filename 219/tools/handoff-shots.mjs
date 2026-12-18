// Drives the built hand-off sheet and the editor's agent bar on a local run (GLENDY_AGENT_ENABLED=false) and saves
// screenshots. The agent "joining" is simulated by bumping the board's revision in the run's local D1.
// Usage: node handoff-shots.mjs <base> <state.json> <d1.sqlite> <outDir>
import { chromium } from 'playwright-core'
import { DatabaseSync } from 'node:sqlite'
const [base, state, sqlite, out] = process.argv.slice(2)
const check = (ok, what) => console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ storageState: state, viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } } })
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
// The agents' own sites are not part of this run.
await ctx.route(/claude\.ai|chatgpt\.com|cursor\.com/, (r) => r.abort())
const page = await ctx.newPage()

await page.goto(`${base}/posts`, { waitUntil: 'networkidle' })
await page.waitForTimeout(2000)
await page.getByRole('button', { name: 'Convert to carousel' }).first().click()
const sheet = page.getByRole('dialog')
await sheet.waitFor()
await page.waitForTimeout(1500)
await page.screenshot({ path: `${out}/1-sheet-desktop.png` })
const promptText = await sheet.locator('pre').first().innerText()
check(promptText.length < 300, `the prompt shows a preview (${promptText.length} chars)`)

await sheet.getByRole('button', { name: /Show all \d+ characters/ }).click()
const full = await sheet.locator('pre').first().innerText()
const id = /"carouselId":"([0-9a-f-]{36})"/.exec(full)?.[1]
check(Boolean(id), `Show all reveals the board id ${id}`)
await page.screenshot({ path: `${out}/2-sheet-full-desktop.png` })
await sheet.getByRole('button', { name: 'Show less' }).click()

const hrefs = {}
for (const tab of ['ChatGPT', 'Cursor', 'Claude Code', 'Codex', 'Other', 'Claude']) {
  await sheet.getByRole('tab', { name: tab, exact: true }).click()
  await page.waitForTimeout(300)
  const link = sheet.getByRole('link', { name: new RegExp(`Open in ${tab}`) })
  hrefs[tab] = (await link.count()) ? await link.getAttribute('href') : null
  const label = tab.toLowerCase().replace(' ', '-')
  await page.screenshot({ path: `${out}/3-tab-${label}-desktop.png` })
}
for (const [tab, href] of Object.entries(hrefs)) if (href) check(decodeURIComponent(href).includes(id), `${tab} link carries the prompt: ${href.slice(0, 48)}…`)

const popup = ctx.waitForEvent('page')
await sheet.getByRole('link', { name: /Open in Claude/ }).click()
await (await popup).close()
check(true, 'Open in Claude opens a new tab')
await page.waitForTimeout(4000)
await page.screenshot({ path: `${out}/4-waiting-desktop.png` })
await sheet.getByRole('button', { name: 'Copy prompt again' }).click()
const copied = await page.evaluate(() => navigator.clipboard.readText())
check(copied === full, `the copy icon copies the whole prompt (${copied.length} chars)`)

const db = new DatabaseSync(sqlite)
const board = db.prepare('SELECT conversion_id AS conversionId, status, revision, title FROM carousel WHERE id = ?').get(id)
check(board?.status === 'draft' && board.revision === 1, `Convert saved the blank board ${JSON.stringify(board)}`)
const drafts = db.prepare("SELECT count(*) AS n FROM carousel WHERE conversion_id = ? AND status = 'generating'").get(board.conversionId)
check(drafts.n === 0, 'no Glendy draft is being written')
db.prepare('UPDATE carousel SET revision = 2 WHERE id = ?').run(id)
await sheet.getByText(/is on the board/).waitFor({ timeout: 15000 })
await page.screenshot({ path: `${out}/5-joined-desktop.png` })
db.prepare('UPDATE carousel SET revision = 1 WHERE id = ?').run(id)
db.close()

await page.goto(`${base}/carousels/${board.conversionId}/${id}`)
await page.waitForTimeout(3000)
const preparing = (await page.getByText('Getting your video ready…').count()) === 1
if (preparing) await page.screenshot({ path: `${out}/6-editor-preparing-desktop.png` })
const t0 = Date.now()
await page.getByRole('button', { name: 'Make it punchier' }).waitFor({ timeout: 300000 })
check(true, `the editor shows the agent bar${preparing ? `, ${Math.round((Date.now() - t0) / 1000)}s after "Getting your video ready…", without a reload` : ''}`)
await page.screenshot({ path: `${out}/6-editor-desktop.png` })
check((await page.getByRole('textbox', { name: /what to change/ }).count()) <= 1, 'one remix input')
await ctx.close()

const phone = await browser.newContext({ storageState: state, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
await phone.route(/claude\.ai|chatgpt\.com|cursor\.com/, (r) => r.abort())
const p2 = await phone.newPage()
await p2.goto(`${base}/posts`, { waitUntil: 'networkidle' })
await p2.waitForTimeout(2000)
await p2.getByRole('button', { name: 'Convert to carousel' }).first().click()
await p2.getByRole('dialog').waitFor()
await p2.waitForTimeout(1500)
await p2.screenshot({ path: `${out}/1-sheet-phone.png` })
await p2.goto(`${base}/carousels/${board.conversionId}/${id}`)
await p2.waitForTimeout(3000)
await p2.screenshot({ path: `${out}/6-editor-phone.png` })
await browser.close()
console.log(JSON.stringify({ carouselId: id, conversionId: board.conversionId }))
