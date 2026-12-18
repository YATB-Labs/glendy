// Records the whole loop with the flag off: Convert on /posts, Open in Claude, the sheet waiting, an agent (agent-run.mjs
// over the real MCP endpoint) joining the board, and the board it built. Usage: node record-loop.mjs <base> <state.json> <mcp-token> <outDir>
import { chromium } from 'playwright-core'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const [base, state, token, out] = process.argv.slice(2)
const check = (ok, what) => console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
const browser = await chromium.launch({ channel: 'chrome' })
const ctx = await browser.newContext({ storageState: state, viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } } })
await ctx.route(/claude\.ai|chatgpt\.com|cursor\.com/, (r) => r.abort())
const page = await ctx.newPage()
await page.goto(`${base}/posts`, { waitUntil: 'networkidle' })
await page.waitForTimeout(2000)
await page.getByRole('button', { name: 'Convert to carousel' }).first().click()
const sheet = page.getByRole('dialog')
await sheet.waitFor()
await page.waitForTimeout(1500)
await sheet.getByRole('button', { name: /Show all \d+ characters/ }).click()
const id = /"carouselId":"([0-9a-f-]{36})"/.exec(await sheet.locator('pre').first().innerText())?.[1]
await page.waitForTimeout(1500)
await sheet.getByRole('button', { name: 'Show less' }).click()
const popup = ctx.waitForEvent('page')
await sheet.getByRole('link', { name: /Open in Claude/ }).click()
await (await popup).close()
await page.waitForTimeout(3000)
await page.screenshot({ path: `${out}/loop-1-waiting.png` })

// The agent: the prompt's steps over MCP, as Claude would run them once the creator hits send.
const agent = promisify(execFile)('node', [new URL('./agent-run.mjs', import.meta.url).pathname, base, token, id])
await sheet.getByText(/is on the board/).waitFor({ timeout: 300000 })
check(true, 'the sheet says the agent is on the board once it makes its first change')
await page.screenshot({ path: `${out}/loop-2-joined.png` })
await page.waitForTimeout(1500)
await sheet.getByRole('link', { name: 'Open the board' }).click()
const { stdout } = await agent
process.stdout.write(stdout)
await page.waitForURL(/\/carousels\//)
await page.waitForTimeout(6000)
await page.screenshot({ path: `${out}/loop-3-board.png` })
const slides = await page.getByText(/^Slide \d$/).count()
check(slides >= 3, `the board shows the agent's slides (${slides} slide labels)`)
await page.waitForTimeout(1500)
await ctx.close()
await browser.close()
