// Temporary, never committed: seeds a wallet, an Instagram account and a scheduled carousel, then drives the wallet, FAQ
// and no-music UI in several languages, and the English fallback with one key removed and one blank.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { createServer } from 'vite'
import { LOCALES } from '../src/i18n/config.ts'
import { codeSentTo, d1Rows, hydrated, submitWhenTurnstileReady } from './verify-harness.ts'
import { installFakeDevVarsForVerify } from './verify-fake-dev-vars.ts'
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
// An app TikTok hasn't approved yet, so that the connect step says so.
installFakeDevVarsForVerify('http://localhost:3171')
writeFileSync('.dev.vars', readFileSync('.dev.vars', 'utf8').replace(/^TIKTOK_DIRECT_POST_AUDITED=.*$/m, 'TIKTOK_DIRECT_POST_AUDITED=false'), { mode: 0o600 })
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
  const jobs = CODES.flatMap((code) => [1280, 390].map((width) => ({ code, width })))
  await Promise.all([1, 2, 3, 4, 5].map(async () => { for (let job = jobs.shift(); job; job = jobs.shift()) {
    const { code, width } = job
    const wide = width === 1280
    const { context, p, errors } = await open(code, { video: code === 'ar' && wide, width })
    const layout = (q: Page, c: string, where: string) => checkLayout(q, c, where, errors)
    const T = cat[code]
    const pause = () => p.waitForTimeout(code === 'ar' && wide ? 1300 : 300)
    const s = (name: string) => p.screenshot({ path: `${OUT}/${code}-${name}-${width}.png` })
    // Wallet
    await p.goto(`${w.base}/billing`)
    await p.getByTestId('wallet-card').waitFor()
    await hydrated(p, '[data-testid=wallet-card] form')
    await has(p, T.billing.walletTitle, `${code} wallet title`)
    await has(p, T.billing.walletRefunded, `${code} wallet refunded`)
    await has(p, T.billing.walletGenerating, `${code} wallet generating`)
    await p.getByTestId('wallet-card').scrollIntoViewIfNeeded()
    await layout(p, code, `/billing ${width}`)
    await pause()
    await p.getByTestId('wallet-card').getByRole('spinbutton').fill('1')
    await p.getByTestId('wallet-card').locator('button[type=submit]').click()
    await has(p, T.billing.walletMinimum.split('{amount}')[0].trim() || T.billing.walletMinimum.split('{amount}')[1].trim(), `${code} wallet minimum error`)
    await p.getByTestId('wallet-card').scrollIntoViewIfNeeded()
    await layout(p, code, `/billing error ${width}`)
    await pause()
    await s('wallet')
    for (const [status, key] of [['open', 'walletAdding'], ['processing', 'walletProcessing'], ['paid', 'walletAdded'], ['failed', 'walletFailed']] as const) {
      await p.goto(`${w.base}/billing?topup=tu_${status}`)
      await p.getByRole('status').first().waitFor()
      await has(p, T.billing[key], `${code} top-up ${status}`)
    }
    // FAQ
    await p.goto(`${w.base}/#faq`)
    await hydrated(p, '[role=combobox]')
    const qs = p.locator('#faq details')
    const n = await qs.count()
    for (let i = 0; i < n; i++) await qs.nth(i).locator('summary').click()
    await has(p, T.landing.faq7Answer, `${code} FAQ 7`)
    await has(p, T.landing.faq8Answer, `${code} FAQ 8`)
    await layout(p, code, `/#faq ${width}`)
    await qs.nth(6).scrollIntoViewIfNeeded()
    await pause()
    await p.locator('#faq').screenshot({ path: `${OUT}/${code}-faq-${width}.png` })
    // The calendar: a planned carousel beside a scheduled post, and what a day's + starts
    await p.goto(`${w.base}/calendar?date=${planDay}`)
    await hydrated(p, 'main button')
    const planned = p.getByRole('link', { name: new RegExp(`Weeknight pasta.*${T.publishing.calendarPlanned}`) }).filter({ visible: true })
    if (!wide) await p.getByRole('tab').filter({ hasText: new RegExp(`(^|\\D)${Number(planDay.slice(8))}$`) }).click()
    await planned.first().waitFor()
    const cut = await planned.first().locator('span').last().evaluate((e) => e.scrollWidth - e.clientWidth)
    check(cut <= 1, `${code} "${T.publishing.calendarPlanned}" fits its ${width}px calendar item${cut > 1 ? `, ${cut}px cut` : ''}`)
    await layout(p, code, `calendar ${width}`)
    await s('calendar')
    const menu = p.locator('[popover]:popover-open')
    if (wide) await planned.first().locator('xpath=ancestor::section[1]').getByRole('button', { name: T.publishing.viewsAddOnDay }).click()
    else await p.getByRole('button', { name: T.publishing.calendarNew, exact: true }).first().click()
    await menu.getByText(T.publishing.calendarNewCarousel, { exact: true }).waitFor()
    if (wide) check(strip((await menu.getAttribute('aria-label'))!) === strip(T.publishing.calendarNewOn.replace('{date}', await short(p, code))), `${code} the day's menu is named "${await menu.getAttribute('aria-label')}"`)
    await p.waitForTimeout(400)
    await layout(p, code, `calendar menu ${width}`)
    await pause()
    await s('calendar-menu')
    await menu.getByRole('button', { name: T.carousels.scratchButton }).click()
    await p.getByRole('dialog').getByText(T.mcp.handoffStyleNoneTopic).first().waitFor({ timeout: 5000 }).catch(async () => { await p.getByRole('dialog').getByRole('combobox').first().click(); await p.getByText(T.mcp.handoffStyleNoneTopic).first().waitFor() })
    check(true, `${code} the scratch dialog says "${T.mcp.handoffStyleNoneTopic}"`)
    await p.waitForTimeout(300)
    await s('calendar-scratch')
    await p.goto(`${w.base}/carousels`)
    await hydrated(p, 'main button')
    await has(p, T.carousels.listIntro, `${code} /carousels intro`)
    await layout(p, code, `/carousels ${width}`)
    await p.goto(`${w.base}/carousels/${planConv}/${plan.carousel.id}`)
    await hydrated(p, '[data-workspace]')
    await has(p, T.publishing.calendarPlannedFor.replace('{date}', await short(p, code)), `${code} the board's day`)
    check(await p.getByRole('button', { name: T.editor.planRemove, exact: true }).count() === 1, `${code} its button is named "${T.editor.planRemove}"`)
    await p.waitForTimeout(500)
    await layout(p, code, `planned board ${width}`)
    await pause()
    await s('planned-board')
    if (wide) {
      await p.route('**/_serverFn/**', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()))
      await p.getByRole('button', { name: T.editor.planRemove, exact: true }).click()
      await p.getByText(strip(T.editor.planRemoveFailed).slice(0, 12), { exact: false }).first().waitFor()
      await has(p, T.editor.planRemoveFailed, `${code} removing it fails`)
      await s('planned-failed')
      await p.unroute('**/_serverFn/**')
      errors.length = 0 // the aborted request
    }
    // Onboarding: why connect an account
    {
      const step = await open(code, { user: 3, width })
      const q = step.p
      await q.emulateMedia({ reducedMotion: 'reduce' })
      await q.setViewportSize({ width, height: 1300 })
      await q.goto(`${w.base}/onboarding/connect`)
      await hydrated(q, 'main button, button')
      await has(q, T.onboarding.connectOptional, `${code} connect step`)
      for (const hint of ['connectHintTiktok', 'connectHintInstagram', 'connectHintFacebook'] as const) await has(q, T.onboarding[hint], `${code} ${hint}`)
      await q.getByRole('button', { name: T.onboarding.whyQuestion }).click()
      const panel = q.getByRole('region', { name: T.onboarding.whyAnswer.replace(/<\/?em>/g, '') })
      await panel.waitFor()
      const words = strip(await panel.innerText())
      const missing = ['whyPosts', 'whyPostsDetail', 'whyConvert', 'whyConvertDetail', 'whyPublish', 'whyPublishDetail'].filter((k) => !words.includes(T.onboarding[k])).concat([T.onboarding.whyControl, T.onboarding.whyControlReplies].some((c) => words.includes(c)) ? [] : ['whyControl'])
      check(!missing.length, `${code} the panel says why, in ${width}px ${missing.join()}`)
      await q.waitForTimeout(400)
      await checkLayout(q, code, `connect step ${width}`, step.errors)
      await q.screenshot({ path: `${OUT}/${code}-why-connect-${width}.png` })
      await step.context.close()
    }
    // Scheduled post sheet
    await p.goto(`${w.base}/calendar?view=list`)
    await hydrated(p, 'main button')
    await p.getByText('Salt tips', { exact: false }).first().click()
    await p.getByRole('note').waitFor()
    await has(p, T.publishing.noticeNoMusicTitle, `${code} scheduled post notice`)
    await p.waitForTimeout(500)
    await layout(p, code, `post sheet ${width}`)
    await pause()
    await s('post-sheet')
    // Share, Post tab
    if (wide) {
      await p.goto(w.base + editor)
      await hydrated(p, '[data-workspace]')
      await p.locator('[data-canvas]').waitFor()
      await p.waitForTimeout(800)
        await p.getByRole('button', { name: T.editorPanels.shareTitle, exact: true }).first().click()
      const sheet = p.getByRole('dialog')
      await sheet.getByRole('tab').nth(1).click()
      await sheet.getByRole('note').waitFor()
      await has(p, T.publishing.noticeNoMusicBody, `${code} Share notice body`)
      await has(p, T.publishing.noticeNoMusicShort, `${code} account chip short form`)
      await p.waitForTimeout(500)
      await layout(p, code, 'Share, Post tab')
        await pause()
      await s('share-post')
    }
    if (wide) {
      await p.goto(`${w.base}/carousels/pb_cv`)
      await hydrated(p, 'main button')
      await has(p, T.carousels.platformReel.replace('{platform}', 'Instagram'), `${code} Reel line`)
      await layout(p, code, 'the conversion page')
      await p.goto(w.base + editor)
      await hydrated(p, '[data-workspace]')
      await p.getByRole('combobox', { name: T.editor.aspectLabel }).click()
      await p.getByRole('option', { name: new RegExp(`16:9.*${T.editor.aspectLandscape}`) }).waitFor()
      check(true, `${code} the shape picker says "${T.editor.aspectLandscape}"`)
      await p.keyboard.press('Escape')
    }
    // The no-watermark add-on on /billing, in each state of the plan
    const plain = (text: string) => text.replace(/<\/?\w+>/g, '').split(/\{\w+\}/).map((x) => x.trim()).sort((x, y) => y.length - x.length)[0]
    const site = (text: string) => plain(text)
    for (const [brand, keys] of [
      ['pb_b1', ['repliesTitle', 'repliesUnlimited', 'repliesNow', 'repliesWithAddon', 'repliesGetPlan', 'repliesNeedsPlan']],
      ['pb_offer', ['repliesTitle', 'repliesRemove', 'repliesRemoveHint']],
      ['pb_on', ['repliesOnTitle', 'repliesEachRule', 'repliesWatermarkOn', 'repliesWatermarkOff', 'repliesCancel', 'repliesCancelHint', 'planAddUnit']],
      ['pb_hold', ['repliesOnHold']],
      ['pb_unpaid', ['repliesPaymentFirst']],
    ] as const) {
      await p.goto(`${w.base}/billing?brand=${brand}`)
      const card = p.getByTestId('auto-replies-card')
      await card.waitFor()
      await hydrated(p, 'button')
      for (const key of keys) await has(p, plain(T.billing[key]), `${code} ${brand} ${key}`)
      await card.scrollIntoViewIfNeeded()
      await layout(p, code, `watermark card ${brand} ${width}`)
      if (brand === 'pb_b1' || brand === 'pb_on' || brand === 'pb_offer') { await pause(); await card.screenshot({ path: `${OUT}/${code}-addon-${brand.slice(3)}-${width}.png` }) }
    }
    // The same offer in the rule editor
    await p.goto(`${w.base}/replies/pb_rule`)
    await hydrated(p, 'form button')
    await p.getByRole('checkbox', { name: /sent with glendy\.ai/ }).click()
    const offer = p.getByRole('dialog')
    await offer.getByRole('button', { name: T.billing.repliesKeep, exact: true }).waitFor()
    await layout(p, code, `the offer in the rule editor ${width}`)
    await pause()
    await s('rule-offer')
    // Landing: the hero pair, the bill and the prices
    await p.goto(`${w.base}/`)
    await hydrated(p, '[role=combobox]')
    for (const key of ['heroSubscription', 'heroSubscriptionHint', 'heroPluginHint', 'needTitle', 'needYouBring', 'needPaid', 'needWeGive', 'needToolBoard', 'needToolStyles', 'needToolPosting', 'needIncluded', 'needTotal', 'needFree', 'how1ConnectTitle', 'how1ConnectBody', 'pricingSubscription', 'pricingFreeReplies', 'pricingMonthlyReplies'])
      await has(p, site(T.landing[key]), `${code} landing ${key}`)
    await layout(p, code, `/ ${width}`)
    await s('hero')
    for (const id of ['need', 'pricing']) { await p.locator(`#${id}`).scrollIntoViewIfNeeded(); await pause(); await p.locator(`#${id}`).screenshot({ path: `${OUT}/${code}-${id}-${width}.png` }) }
    // The MCP page of someone whose agent works
    await p.goto(`${w.base}/mcp`)
    await hydrated(p, 'pre + div button')
    for (const key of ['startTitle', 'startPaste', 'connectPaste']) await has(p, T.mcp[key], `${code} /mcp ${key}`)
    await layout(p, code, `/mcp ${width}`)
    await pause()
    await s('mcp')
    // The blog's size graphic: in Arabic and Spanish the post is translated, elsewhere it is English around translated names
    await p.goto(`${w.base}/${code}/blog/instagram-carousel-size-specs-2026`)
    const figure = p.locator('figure').filter({ has: p.getByRole('group', { name: T.blogPage.ratio }) })
    await hydrated(p, 'figure button')
    for (const [ratio, key] of [['1.91:1', 'ratioLandscape'], ['1:1', 'ratioSquare'], ['4:5', 'ratioPortrait'], ['3:4', 'ratioTallest']] as const) {
      await figure.getByRole('button', { name: ratio, exact: true }).click()
      await figure.locator('figcaption').getByText(T.blogPage[key], { exact: true }).waitFor()
    }
    check(true, `${code} the size graphic names its four shapes`)
    await figure.scrollIntoViewIfNeeded()
    await figure.screenshot({ path: `${OUT}/${code}-ratio-${width}.png` })
    // Onboarding: no agent yet, one signed in, one that works, and the first prompt. Then the welcome tour's first two screens.
    for (const [user, path, keys] of [
      [2, '/onboarding/agent', ['connectPaste', 'connectWaiting']],
      [3, '/onboarding/agent', ['connectChecking']],
      [4, '/onboarding/agent', ['connectDone']],
      [4, '/onboarding/start', ['startTitle', 'startPaste']],
      [5, '/onboarding/welcome', []],
    ] as const) {
      const other = await open(code, { width, user })
      const q = other.p
      await q.goto(w.base + path)
      await hydrated(q, 'button')
      for (const key of keys) await has(q, T.mcp[key], `${code} ${path} ${key}`)
      if (path === '/onboarding/agent') await has(q, T.onboarding.agentTitle, `${code} agentTitle`)
      if (user === 2) await has(q, plain(T.onboarding.agentHelp), `${code} agentHelp`)
      if (user === 5) {
        await has(q, T.welcome.toolsHeadline, `${code} welcome 1`)
        await q.waitForTimeout(4500)
      }
      await checkLayout(q, code, `${path} as user ${user} ${width}`, other.errors)
      await q.screenshot({ path: `${OUT}/${code}-${path.split('/').pop()}-${user}-${width}.png` })
      if (user === 5) {
        await q.getByRole('button', { name: T.common.continue, exact: true }).or(q.getByRole('button', { name: T.common.next ?? '-', exact: true })).first().click()
        await has(q, T.welcome.pairHeadline, `${code} welcome 2`)
        await has(q, T.welcome.pairLine, `${code} welcome 2 line`)
        await q.screenshot({ path: `${OUT}/${code}-welcome-pair-${width}.png` })
      }
      await other.context.close()
    }
    if (code === 'ar' && wide) for (const path of ['/calendar', '/posts', '/carousels', '/carousels/new', '/styles', '/styles/new', '/uploads', '/brand', '/support', '/replies', '/changelog']) {
      await p.goto(w.base + path)
      await p.waitForTimeout(900)
      const found = await edges(p)
      check(!found.length, `ar ${path}: no mark on the wrong side${found.map((f) => `
    ${f}`).join('')}`)
    }
    const video = p.video()
    await context.close()
    if (video) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', await video.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/ar-walkthrough.mp4`])
  } }))

  // Someone with no carousel yet
  run(`UPDATE profile SET onboarding_completed_at = 1 WHERE user_id = 'pb_u2'`)
  await Promise.all(CODES.map(async (code) => {
    const { context, p, errors } = await open(code, { user: 2, width: 390 })
    await p.goto(`${w.base}/carousels`)
    await hydrated(p, 'main button')
    await has(p, cat[code].carousels.listEmptyHandoff, `${code} no carousels yet`)
    await checkLayout(p, code, 'no carousels yet', errors)
    await p.screenshot({ path: `${OUT}/${code}-carousels-empty-390.png` })
    await context.close()
  }))

  // The English fallback: a missing key, a blank one, and a missing FAQ answer, in a right-to-left and a left-to-right language.
  for (const code of ['ar', 'de']) {
    for (const [file, key, how] of [['billing', 'walletOptional', 'missing'], ['billing', 'walletAdd', 'blank'], ['landing', 'faq7Answer', 'missing'], ['publishing', 'noticeNoMusicTitle', 'blank']] as const) {
      const path = `src/i18n/locales/${code}/${file}.ts`
      const src = readFileSync(path, 'utf8')
      if (!edited.has(path)) edited.set(path, src)
      const line = new RegExp(`^  ${key}:(?:\\s*\\n)?.*\\n`, 'm')
      if (!line.test(src)) throw new Error(`${key} not found in ${path}`)
      writeFileSync(path, src.replace(line, how === 'missing' ? '' : `  ${key}: '',\n`))
    }
  }
  await new Promise((r) => setTimeout(r, 4000))
  for (const code of ['ar', 'de']) {
    const { context, p, errors } = await open(code)
    const layout = (q: Page, c: string, where: string) => checkLayout(q, c, where, errors)
    const E = cat.en
    const res = await fetch(`${w.base}/`, { headers: { cookie: `glendy_locale=${code}` } })
    const html = await res.text()
    check(res.status === 200 && html.includes(E.landing.faq7Answer.slice(0, 25)) && /<html[^>]*data-partial/.test(html), `fallback ${code}: the server's own HTML has the English FAQ answer and marks the page partial`)
    await p.goto(`${w.base}/billing`)
    await hydrated(p, '[data-testid=wallet-card] form')
    await has(p, E.billing.walletOptional, `fallback ${code} missing walletOptional`)
    await has(p, E.billing.walletAdd, `fallback ${code} blank walletAdd`)
    await has(p, cat[code].billing.walletTitle, `fallback ${code} other strings stay translated`)
    await p.getByTestId('wallet-card').scrollIntoViewIfNeeded()
    await layout(p, code, 'fallback /billing')
    await p.getByTestId('wallet-card').screenshot({ path: `${OUT}/fallback-${code}-wallet.png` })
    await p.goto(`${w.base}/#faq`)
    await hydrated(p, '[role=combobox]')
    await p.locator('#faq details').nth(6).locator('summary').click()
    await has(p, E.landing.faq7Answer, `fallback ${code} missing faq7Answer`)
    await layout(p, code, 'fallback /#faq')
    await p.goto(`${w.base}/calendar?view=list`)
    await hydrated(p, 'main button')
    await p.getByText('Salt tips', { exact: false }).first().click()
    await p.getByRole('note').waitFor()
    await has(p, E.publishing.noticeNoMusicTitle, `fallback ${code} blank noticeNoMusicTitle`)
    const raw = await p.evaluate(() => /\b(billing|landing|publishing)\.[a-z]\w+/.exec(document.body.innerText)?.[0] ?? null)
    check(raw === null, `fallback ${code}: no raw key on the page${raw ? `: ${raw}` : ''}`)
    await context.close()
  }
} finally {
  for (const [path, src] of edited) writeFileSync(path, src)
  await browser.close()
  w.stop()
  rmSync(`${OUT}/raw`, { recursive: true, force: true })
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED')
process.exit(failed ? 1 : 0)
