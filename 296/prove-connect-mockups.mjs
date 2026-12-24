// Clicks through the three mockups on /dev/onboarding-connect in installed Chrome, and saves screenshots and recordings.
// Usage, from the repo root with `vite dev --port 3151` up (any .dev.vars): node prove-connect-mockups.mjs <out-dir>
import { createRequire } from 'node:module'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
const { chromium } = createRequire(join(process.cwd(), 'package.json'))('playwright-core')
const BASE = process.env.BASE ?? 'http://localhost:3151'
const OUT = process.argv[2]
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok, what) => (console.log(`${ok ? '✓' : '✗'} ${what}`), (failed += +!ok))
const browser = await chromium.launch({ channel: 'chrome' })

async function open(variant, width, { replies = false, connected = false, video } = {}) {
  const page = await browser.newPage({ viewport: { width, height: width > 600 ? 900 : 844 }, deviceScaleFactor: 2, ...(video && { recordVideo: { dir: join(OUT, 'raw', video), size: { width, height: 900 } } }) })
  const problems = []
  page.on('pageerror', (e) => problems.push(e.message))
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()))
  page.on('request', (r) => r.url().includes('/api/auth/') && !r.url().includes('get-session') && problems.push(`asked ${r.url()}`))
  await page.goto(`${BASE}/dev/onboarding-connect?variant=${variant}&replies=${replies}&connected=${connected}`, { waitUntil: 'networkidle' })
  const label = `v${variant} ${width}px${replies ? ' flag on' : ' flag off'}`
  return { page, label, shot: (name) => page.locator('main').screenshot({ path: join(OUT, `v${variant}-${name}-${width > 600 ? 'desktop' : 'mobile'}.png`) }), done: async () => {
    check(problems.length === 0, `${label}: no page errors and no request to a connect route ${problems.join(' | ').slice(0, 400)}`)
    await page.close()
  } }
}
const seen = (page, text) => page.getByText(text, { exact: true }).filter({ visible: true }).count()

// Connects Instagram as a person would: through the picker with the flag on, through the one link with it off.
async function connectInstagram(page, replies) {
  await page.getByText('+ Add an Instagram account').click()
  if (replies) {
    const box = page.getByRole('checkbox', { name: /Manage comments/ }).filter({ visible: true })
    if (!(await box.isChecked())) await box.check()
    await page.getByRole('button', { name: 'Continue to Instagram' }).click()
  }
  await page.getByText('@juniperkitchen is connected.').waitFor()
}

async function drive(variant, width, replies) {
  const { page, label, shot, done } = await open(variant, width, { replies })
  const tag = replies ? 'flag-on' : 'flag-off'
  check((await page.evaluate(() => document.documentElement.scrollWidth)) <= width, `${label}: nothing scrolls sideways`)
  check((await page.getByRole('button', { name: 'Skip for now' }).count()) === 1, `${label}: offers Skip for now`)
  check((await seen(page, 'Beta')) > 0 === (replies && variant !== 2), `${label}: Beta shows ${replies && variant !== 2 ? 'with auto-replies' : 'nowhere yet'}`)
  await shot(`${tag}-start`)
  if (variant === 1) {
    const before = await page.getByRole('img', { name: 'Not unlocked yet' }).count()
    check(before === (replies ? 4 : 3), `${label}: lists ${before} unlocks, none ticked`)
    for (const q of ['Do I have to connect?', 'Will glendy post without asking?', 'What access does it ask for?', 'Can I undo it?']) {
      await page.getByText(q).click()
      check((await page.locator('details[open] p').filter({ visible: true }).count()) === 1, `${label}: “${q}” opens its answer and closes the last`)
    }
    await shot(`${tag}-question`)
    await connectInstagram(page, replies)
    check((await page.getByRole('img', { name: 'Unlocked', exact: true }).count()) === before, `${label}: connecting ticks all ${before}`)
  }
  if (variant === 2) {
    for (const [tab, words] of [['Posts', 'See all your posts and stats'], ['Carousels', 'Turn posted videos into carousels'], ['Calendar', 'Publish and schedule posts'], ...(replies ? [['Auto replies', 'Auto-reply to comments Beta']] : [])]) {
      await page.getByRole('button', { name: tab, exact: true }).click()
      check((await seen(page, words)) === 1, `${label}: ${tab} previews “${words}”`)
      await shot(`${tag}-${tab.toLowerCase().replace(' ', '-')}`)
    }
    check((await page.getByRole('button', { name: 'Auto replies' }).count()) === +replies, `${label}: Auto replies tab ${replies ? 'shows' : 'is hidden'}`)
    await connectInstagram(page, replies)
    check((await seen(page, 'Unlocked')) === 1, `${label}: connecting turns Example into Unlocked`)
  }
  if (variant === 3) {
    check((await seen(page, 'Connect where you post')) === 0, `${label}: no account asked for before a goal is picked`)
    await page.getByRole('checkbox', { name: /See all your posts/ }).check()
    check((await seen(page, 'Leaves off: Publish posts')) === (replies ? 1 : 0), `${label}: viewing alone ${replies ? 'leaves posting off on TikTok' : 'still says it asks for both, as today'}`)
    await shot(`${tag}-one-goal`)
    if (replies) {
      await page.getByRole('checkbox', { name: /See all your posts/ }).uncheck()
      await page.getByRole('checkbox', { name: /Auto-reply/ }).check()
      check((await page.getByRole('region', { name: 'TikTok' }).count()) === 0 && (await page.getByRole('region', { name: 'Instagram' }).count()) === 1, `${label}: auto-replies need Instagram alone`)
      check((await seen(page, 'Asks for: View posts and Manage comments')) === 1, `${label}: says what Instagram is asked for`)
    }
    await connectInstagram(page, replies)
  }
  await page.waitForTimeout(400)
  await shot(`${tag}-connected`)
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  check((await page.getByRole('status').filter({ hasText: 'opens /mcp' }).count()) === 1, `${label}: Skip becomes Continue, and finishes`)
  await done()
}

async function record(variant) {
  const { page, done } = await open(variant, 1280, { replies: true, video: `v${variant}` })
  const beat = () => page.waitForTimeout(900)
  await beat()
  if (variant === 1) for (const q of ['Do I have to connect?', 'Can I undo it?']) { await page.getByText(q).click(); await beat() }
  if (variant === 2) for (const tab of ['Carousels', 'Calendar', 'Auto replies', 'Posts']) { await page.getByRole('button', { name: tab, exact: true }).click(); await beat() }
  if (variant === 3) for (const goal of [/See all/, /Auto-reply/]) { await page.getByRole('checkbox', { name: goal }).check(); await beat() }
  await page.getByText('+ Add an Instagram account').click()
  await beat()
  const box = page.getByRole('checkbox', { name: /Manage comments/ }).filter({ visible: true })
  if (!(await box.isChecked())) await box.check()
  await beat()
  await page.getByRole('button', { name: 'Continue to Instagram' }).click()
  await beat()
  await page.mouse.wheel(0, -3000)
  await beat()
  await done()
}

// Today's step, drawn from the same cards, isn't here: it needs a login. See verify:flow's onboarding screenshots.
const jobs = [1, 2, 3].flatMap((v) => [...[1280, 390].flatMap((w) => [true, false].map((r) => () => drive(v, w, r))), () => record(v)])
await Promise.all([0, 1, 2].map(async () => { while (jobs.length) await jobs.shift()() }))
await browser.close()
console.log(failed ? `FAIL: ${failed}` : 'PASS')
process.exit(failed ? 1 : 0)
