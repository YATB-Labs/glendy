// Temporary, never committed: seeds a wallet, an Instagram account and a scheduled carousel, then drives the wallet, FAQ
// and no-music UI in several languages, and the English fallback with one key removed and one blank.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { createServer } from 'vite'
import { LOCALES } from '../src/i18n/config.ts'
import { codeSentTo, d1Rows, hydrated, submitWhenTurnstileReady } from './verify-harness.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'
import { misread, unmirrored } from './verify-mirror.ts'
import { freshState } from './verify-state.ts'

const OUT = process.argv[2]
mkdirSync(OUT, { recursive: true })
type Catalog = Record<string, Record<string, string>>
const vite = await createServer({ configFile: false, resolve: { tsconfigPaths: true }, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const cat: Record<string, Catalog> = {}
const CODES = ['ar', 'he', 'fa', 'ur', 'ja', 'de', 'hi'] as const
for (const l of ['en', ...CODES]) cat[l] = ((await vite.ssrLoadModule(`/src/i18n/locales/${l}/index.ts`)) as { default: Catalog }).default
await vite.close()

let failed = 0
const check = (ok: boolean, msg: string) => { console.log(`${ok ? '✓' : '✗'} ${msg}`); failed += +!ok }
Object.assign(process.env, { BILLING_ENABLED: 'true' })
process.env.VITE_PUBLIC_SUPPORT_EMAIL = 'help@example.com'
process.env.VITE_PUBLIC_SUPPORT_BOOKING_URL = 'https://example.com/book'
process.env.VERIFY_STATE = freshState(Date.now())
for (const i of [0, 1, 2]) execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `glendy-media/brands/pb_b1/exports/pb_ex/0${i}.jpg`, '--file', 'public/brand/glendy-1024.png', '--content-type', 'image/png', '--local', '--persist-to', process.env.VERIFY_STATE], { stdio: 'ignore' })
const w = await startMcpWorker('3171', 'pb')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const edited = new Map<string, string>()
try {
  const now = Date.now()
  const run = (sql: string) => d1Rows(sql)
  run(`INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('pb_u1', 'Dana', 'creator', 1)`)
  run(`INSERT INTO social_account (id, platform, platform_account_id, handle, last_synced_at) VALUES ('pb_ig', 'instagram', '17841400000009999', 'dana.studio', ${now})`)
  run(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES ('pb_c', 'pb_b1', 'pb_ig', 'instagram', 'active', 'instagram_basic instagram_content_publish instagram_manage_comments instagram_manage_messages instagram_business_basic instagram_business_content_publish', 'pb_u1', 0)`)
  const day = 86_400_000
  const image = (id: string, model: string, status: string, hold: number, cost: number | null, at: number) => {
    const settings = model.startsWith('google') ? { model, aspectRatio: '1:1', resolution: '1K', outputFormat: 'jpeg' } : { model, size: '1024x1024', quality: 'medium', outputFormat: 'jpeg' }
    run(`INSERT INTO image_generation (id, user_id, brand_id, prompt, settings, reference_asset_ids, asset_id, status, hold_micros, cost_micros, created_at) VALUES ('${id}', 'pb_u1', 'pb_b1', 'A plate', '${JSON.stringify(settings)}', '[]', 'as_${id}', '${status}', ${hold}, ${cost}, ${at})`)
    run(`INSERT INTO wallet_ledger (reference_id, entry_type, user_id, amount_micros, created_at) VALUES ('${id}', 'image_hold', 'pb_u1', ${-hold}, ${at})`)
    if (cost !== null && hold !== cost) run(`INSERT INTO wallet_ledger (reference_id, entry_type, user_id, amount_micros, created_at) VALUES ('${id}', 'image_settle', 'pb_u1', ${hold - cost}, ${at + 1})`)
  }
  for (const s of ['open', 'processing', 'paid', 'failed', 'expired']) run(`INSERT INTO wallet_topup (id, user_id, amount_cents, status) VALUES ('tu_${s}', 'pb_u1', 1000, '${s}')`)
  run(`INSERT INTO wallet_ledger (reference_id, entry_type, user_id, amount_micros, created_at) VALUES ('tu_paid', 'topup', 'pb_u1', 10000000, ${now - 3 * day})`)
  image('g1', 'openai/gpt-image-2.6-sunburst', 'ready', 60000, 42130, now - 2 * day)
  image('g2', 'openai/gpt-image-2.6-flare', 'failed', 60000, 0, now - day)
  image('g3', 'google/nano-banana-3', 'generating', 45000, null, now)

  const made = (await w.call('create_carousel', { brandId: 'pb_b1', title: '3 salt tips' })) as unknown as { carousel: { id: string } }
  const carouselId = made.carousel.id
  const frames = (await w.call('create_frame', { carouselId, frames: [{ layout: 'hook' }, { layout: 'quote' }, { layout: 'cta' }] })) as unknown as { frameIds: string[] }
  await w.call('update_carousel', { carouselId, ops: frames.frameIds.map((slideId) => ({ op: 'slide.link', slideId, toIndex: 99, swap: false })) })
  const [c] = d1Rows(`SELECT conversion_id AS conv, revision FROM carousel WHERE id = '${carouselId}'`)
  const editor = `/carousels/${c.conv}/${carouselId}`
  // A scheduled Instagram carousel, as Share leaves it.
  run(`INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('pb_ex', '${carouselId}', ${c.revision}, '4:5', 'ready')`)
  for (const i of [0, 1, 2]) run(`INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES ('pb_ex', ${i}, 'brands/pb_b1/exports/pb_ex/0${i}.jpg', 1080, 1350)`)
  run(`INSERT INTO publish_post (id, brand_id, source, carousel_export_id, caption, scheduled_at, created_by_user_id) VALUES ('pb_post', 'pb_b1', 'carousel', 'pb_ex', 'Salt tips caption', ${now + 5 * day}, 'pb_u1')`)
  run(`INSERT INTO publish_job (id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status, carousel_export_id, slide_ordinals, post_id) VALUES ('pb_job', 'pb_b1', 'pb_ig', 'instagram', 'pb_u1', 'Salt tips caption', '{}', 'scheduled', 'pb_ex', '[0,1,2]', 'pb_post')`)

  // The rule editor, and a brand in each state of the plan and its no-watermark add-on.
  run(`INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, public_replies, watermark, status, created_by_user_id) VALUES ('pb_rule', 'pb_b1', 'pb_c', 'all_posts', 'any_comment', '["Thanks!"]', 1, 'active', 'pb_u1')`)
  const PLANS = [['offer', 'active', 0], ['on', 'active', 1], ['hold', 'past_due', 1], ['unpaid', 'past_due', 0]] as const
  for (const [i, [id, status, addon]] of PLANS.entries()) {
    run(`INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('pb_${id}', 'pb_u1', 'Studio ${i + 2}', ${now + 1000 + i})`)
    run(`INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, quantity, auto_reply_addon, current_period_start, current_period_end, stripe_synced_at) VALUES ('sub_${id}', 'pb_${id}', 'pb_u1', 'cus_pb', '${status}', 1, ${addon}, ${now - 5 * day}, ${now + 25 * day}, ${now})`)
  }
  // Agents: user 1's has proved it works, user 2 has none, user 3's has only signed in, user 4's works and onboarding is not done, user 5 has just signed up.
  run(`UPDATE mcp_oauth_grant SET verified_at = ${now} WHERE user_id = 'pb_u1'`)
  run(`DELETE FROM mcp_oauth_grant WHERE user_id = 'pb_u2'`)
  for (const n of [3, 4, 5]) run(`INSERT INTO user (id, name, email, email_verified) VALUES ('pb_u${n}', 'User ${n}', 'pb-${n}@example.com', 1)`)
  for (const n of [2, 3, 4]) run(`INSERT INTO profile (user_id, display_name, use_case) VALUES ('pb_u${n}', 'Dana', 'creator')`)
  for (const n of [3, 4]) {
    run(`INSERT INTO brand (id, owner_user_id, name) VALUES ('pb_b${n}', 'pb_u${n}', 'Brand ${n}')`)
    run(`INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at, verified_at) VALUES ('pb_g${n}', 'pb_u${n}', 'pb_client', '127.0.0.1:9999', 'mcp', '${w.mcpUrl}', 'pb_a${n}', ${now + day}, 'pb_r${n}', ${now + day}, ${n === 4 ? now : null})`)
  }

  const viewport = { width: 1280, height: 900 }
  const login = async (n: number) => {
    const guest = await browser.newContext({ viewport })
    const page = await guest.newPage()
    await page.goto(`${w.base}/login`)
    await hydrated(page, 'button')
    await page.getByRole('button', { name: 'Email me a login code instead' }).click()
    await page.getByLabel('Email').fill(`pb-${n}@example.com`)
    const since = w.log().length
    await submitWhenTurnstileReady(page, 'Email me a code')
    await page.getByLabel('Code').fill(await codeSentTo(w.log, `pb-${n}@example.com`, since))
    await page.getByRole('button', { name: 'Log in', exact: true }).click()
    await page.waitForURL((url) => !url.pathname.startsWith('/login'))
    const state = await guest.storageState()
    await guest.close()
    return state
  }
  const states = [await login(1), ...(await Promise.all([2, 3, 4, 5].map(login)))]

  const open = async (code: string, opts: { video?: boolean; width?: number; user?: number } = {}) => {
    const size = { width: opts.width ?? 1280, height: 900 }
    const errors: string[] = []
    const context = await browser.newContext({ viewport: size, timezoneId: 'UTC', storageState: states[(opts.user ?? 1) - 1], ...(opts.video ? { recordVideo: { dir: `${OUT}/raw`, size } } : {}) })
    context.setDefaultTimeout(20_000)
    await context.addCookies([{ name: 'glendy_locale', value: code, url: w.base }])
    const p = await context.newPage()
    p.on('pageerror', (e) => errors.push(e.message.slice(0, 300)))
    p.on('console', (m) => m.type() === 'error' && !/\/(site\/|api\/)/.test(m.location().url) && errors.push(`${m.text().slice(0, 300)} ${m.location().url}`))
    return { context, p, errors }
  }
  const edges = (p: Page) => p.evaluate(() => {
    // Latin words in a right-to-left line that begin or end with a mark: the mark jumps to the other side unless isolated.
    const out = new Set<string>()
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const text = walk.currentNode.textContent!.trim(), e = walk.currentNode.parentElement!
      if (!e.checkVisibility({ visibilityProperty: true }) || e.closest('script, style, bdi') || /[\u200e\u200f\u2066-\u2068]/.test(text) || getComputedStyle(e).direction !== 'rtl' || getComputedStyle(e).unicodeBidi === 'plaintext') continue
      if (/[A-Za-z]/.test(text) && !/[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text) && (/^[^\p{L}\p{N}]/u.test(text) || /[^\p{L}\p{N}]$/u.test(text) || /^\d+\.[A-Za-z]/.test(text))) out.add(`edge mark: ${text.slice(0, 60)}`)
    }
    return [...out]
  })
  const checkLayout = async (p: Page, code: string, where: string, errors: string[]) => {
    const bad = [...(LOCALES[code as 'ar'].dir === 'rtl' ? await edges(p) : []), ...(LOCALES[code as 'ar'].dir === 'rtl' ? await unmirrored(p) : []), ...(await misread(p))]
    const over = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    const tag = await p.evaluate(() => `${document.documentElement.lang} ${document.documentElement.dir}`)
    check(!bad.length && over <= 0 && tag === `${code} ${LOCALES[code as 'ar'].dir}` && !errors.length, `${code} ${where}: ${tag}, layout mirrors and fits, no console error${[...bad, ...errors.splice(0), ...(over > 0 ? [`${over}px over`] : [])].map((b) => `\n    ${b}`).join('')}`)
  }
  const strip = (s: string) => s.replace(/[\u2066-\u2069\u200e\u200f]/g, '')
  const has = async (p: Page, text: string, what: string) => check(strip(await p.locator('body').innerText()).includes(strip(text)), `${what}: "${text.slice(0, 80)}"`)

  // A Reel in progress, whose line names the platform and the kind.
  run(`INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, surface, duration_ms, caption, posted_at) VALUES ('pb_reel', 'instagram', 'pb_ig', '1', 'https://www.instagram.com/reel/1', 'video', 'reel', 17000, 'Salt early', ${now})`)
  run(`INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('pb_cv', 'pb_b1', 'pb_reel', 'pb_u1', 'ready')`)
  // A carousel planned for a day, two days from now.
  const planDay = new Date(now + 2 * day).toISOString().slice(0, 10)
  const short = (q: Page, l: string) => q.evaluate(([loc, d]) => { const [y, m, n] = d.split('-').map(Number); return new Intl.DateTimeFormat(loc, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(y, m - 1, n)) }, [`${(LOCALES[l as 'ar'] as { intl?: string }).intl ?? l}-u-ca-gregory-nu-latn`, planDay])
  const plan = (await w.call('create_carousel', { brandId: 'pb_b1', title: 'Weeknight pasta' })) as unknown as { carousel: { id: string } }
  await w.call('create_frame', { carouselId: plan.carousel.id, frames: [{ layout: 'hook' }] })
  run(`UPDATE carousel SET planned_day = '${planDay}' WHERE id = '${plan.carousel.id}'`)
  const [{ conv: planConv }] = d1Rows(`SELECT conversion_id AS conv FROM carousel WHERE id = '${plan.carousel.id}'`) as { conv: string }[]
  const jobs = (Object.keys(LOCALES) as string[]).filter((c) => c !== 'en' && (!process.env.ONLY || process.env.ONLY.split(',').includes(c))).map((code) => code)
  jobs.unshift('en')
  const cont: Record<string, number> = {}
  await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9].map(async () => { for (let code = jobs.shift(); code; code = jobs.shift()) {
    const { context, p, errors } = await open(code, { width: 390 })
    // Text cut off or past its box: on the page, in a button, or on the bill.
    const fits = async (q: Page, where: string) => {
      const bad = await q.evaluate(() => {
        const out: string[] = []
        if (document.documentElement.scrollWidth > innerWidth) out.push(`page ${document.documentElement.scrollWidth - innerWidth}px over`)
        for (const e of document.querySelectorAll<HTMLElement>('main button, main a, [data-testid=auto-replies-card] *, dialog *, #need dd, #need dt, #need p, #pricing p')) {
          if (!e.checkVisibility() || e.closest('pre, .truncate, svg, [role=img], .line-clamp-2, [inert]')) continue
          const r = e.getBoundingClientRect()
          if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline' && e.innerText?.trim()) out.push(`"${e.innerText.slice(0, 40)}" ${e.scrollWidth - e.clientWidth}px too wide`)
          if (r.width && (r.left < -1 || r.right > innerWidth + 1) && !e.closest('#board, [class*=overflow]') && e.innerText?.trim()) out.push(`"${e.innerText.slice(0, 40)}" off screen`)
        }
        return [...new Set(out)].slice(0, 5)
      })
      check(!bad.length && !errors.length, `${code} ${where} fits${[...bad, ...errors.splice(0)].map((x) => `\n    ${x}`).join('')}`)
    }
    await p.goto(`${w.base}/calendar?date=${planDay}`)
    await hydrated(p, 'main button')
    await fits(p, '/calendar')
    await p.goto(`${w.base}/carousels/${planConv}/${plan.carousel.id}`)
    await hydrated(p, '[data-workspace]')
    await p.locator('header a[href*="date="]').waitFor()
    await p.locator('header').first().screenshot({ path: `${OUT}/${code}-planned.png` })
    await p.goto(`${w.base}/carousels`)
    await hydrated(p, 'main button')
    await fits(p, '/carousels')
    for (const brand of ['pb_b1', 'pb_offer', 'pb_on']) {
      await p.goto(`${w.base}/billing?brand=${brand}`)
      await p.getByTestId('auto-replies-card').waitFor()
      await hydrated(p, '[data-testid=auto-replies-card] button')
      await fits(p, `/billing ${brand}`)
      if (brand !== 'pb_offer') await p.getByTestId('auto-replies-card').screenshot({ path: `${OUT}/${code}-${brand}.png` })
    }
    await p.goto(`${w.base}/`)
    await p.locator('#need').waitFor()
    await hydrated(p, '[role=combobox]')
    await fits(p, '/')
    await p.locator('#need').screenshot({ path: `${OUT}/${code}-need.png` })
    await p.goto(`${w.base}/replies/pb_rule`)
    await hydrated(p, 'form button')
    await p.getByRole('checkbox', { name: /sent with glendy\.ai/ }).click()
    await p.locator('dialog[open]').waitFor()
    await fits(p, 'the offer in the rule editor')
    await context.close()
    const step = await open(code, { user: 3, width: 390 })
    await step.p.goto(`${w.base}/onboarding/connect`)
    await hydrated(step.p, 'main button, button')
    await fits(step.p, '/onboarding/connect')
    await step.p.locator('button.group[aria-expanded]').click()
    const reasons = step.p.locator('[role=region][aria-labelledby$="-title"]')
    await reasons.waitFor()
    await step.p.waitForTimeout(300)
    const box = (await reasons.boundingBox())!
    const top = box.y + (await step.p.evaluate(() => scrollY))
    check(top >= 0 && box.x >= 0 && box.x + box.width <= 390, `${code} why connect: the panel starts ${Math.round(top)}px from the page's top`)
    await fits(step.p, 'why connect')
    await reasons.screenshot({ path: `${OUT}/${code}-why.png` })
    await step.context.close()
    const desk = await open(code)
    await desk.p.goto(`${w.base}/calendar?date=${planDay}`)
    await hydrated(desk.p, 'main button')
    const item = desk.p.getByRole('link', { name: /Weeknight pasta/ }).filter({ visible: true }).first()
    await item.waitFor()
    const cut = await item.locator('span').last().evaluate((e) => [e.scrollWidth - e.clientWidth, e.textContent])
    check((cut[0] as number) <= 1, `${code} "${cut[1]}" fits the month's cell${(cut[0] as number) > 1 ? `, ${cut[0]}px cut` : ''}`)
    await fits(desk.p, '/calendar at 1280')
    await item.locator('xpath=ancestor::section[1]').getByRole('button').last().click()
    await desk.p.locator('[popover]:popover-open').waitFor()
    await desk.p.waitForTimeout(250)
    await fits(desk.p, "a day's menu")
    await desk.p.locator('[popover]:popover-open').screenshot({ path: `${OUT}/${code}-menu.png` })
    await desk.context.close()
    const wide = await open(code, { user: 5 })
    await wide.p.goto(`${w.base}/onboarding/welcome`)
    await hydrated(wide.p, 'main button')
    const next = wide.p.locator('main button.lg\\:min-w-40')
    const tops: number[] = []
    for (let i = 0; i < 2; i++) {
      const gap = await wide.p.evaluate(() => { const b = document.querySelector('main button.lg\\:min-w-40')!.getBoundingClientRect(); const x = [...document.querySelectorAll('[aria-live=polite] h1, [aria-live=polite] p:not(.sr-only)')].at(-1)!.getBoundingClientRect(); return [Math.round(b.top - x.bottom), Math.round(b.bottom)] })
      tops.push(gap[1])
      check(gap[0] >= 16 && gap[1] <= 900, `${code} welcome ${i + 1}: ${gap[0]}px between the words and Continue, which ends at ${gap[1]}`)
      if (i === 0) await next.click()
      await wide.p.waitForTimeout(100)
    }
    cont[code] = tops[1] - tops[0]
    await wide.context.close()
  } }))
  console.log('how far Continue moves from screen 1 to 2:', JSON.stringify(Object.fromEntries(Object.entries(cont).filter(([, v]) => v))))
} finally {
  for (const [path, src] of edited) writeFileSync(path, src)
  await browser.close()
  w.stop()
  rmSync(`${OUT}/raw`, { recursive: true, force: true })
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
