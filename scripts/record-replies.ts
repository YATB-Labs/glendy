// Screen recordings of comment auto-replies (docs/design/auto-replies.md) for PR review: one paced recording per flow,
// against a local Worker and the fake TikTok and Meta servers, the way verify:flow runs. verify:flow proves the
// behavior; this only films it, so a viewer can follow each step. The last flow turns COMMENT_AUTO_REPLY_ENABLED off
// in .dev.vars for its own dev server and puts the file back afterwards.
// Usage: npm run record:replies   (needs the fake-server .dev.vars verify:flow uses, `npm run db:migrate:local` and
// ffmpeg; run it at least a minute after verify:flow, which shares the code-send limit)
// Writes <flow>.mp4 and <flow>-preview.gif to OUT (default .pr-artifacts/<branch>).
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { type Browser, type BrowserContextOptions, chromium, type Locator, type Page } from 'playwright-core'
import { FAKE_INSTAGRAM_ACCOUNTS, FAKE_META_PORT, fakeInstagramMedia, startFakeMeta } from './fake-meta.ts'
import { FAKE_TIKTOK_PORT, startFakeTiktok } from './fake-tiktok.ts'
import { d1Rows, hydrated, pickOption, until, skipWelcomeStory } from './verify-harness.ts'

const DEV_VARS = '.dev.vars'
const devVars = parseEnv(readFileSync(DEV_VARS, 'utf8')) as Record<string, string | undefined>
const BASE = new URL(devVars.BETTER_AUTH_URL ?? '').origin
if (devVars.TIKTOK_AUTH_ORIGIN !== `http://localhost:${FAKE_TIKTOK_PORT}`) throw new Error('Point the TIKTOK_* values in .dev.vars at the fake TikTok server, as in .dev.vars.example')
if (devVars.META_AUTH_ORIGIN !== `http://localhost:${FAKE_META_PORT}`) throw new Error('Point the META_* values in .dev.vars at the fake Meta server, as in .dev.vars.example')
if (devVars.COMMENT_AUTO_REPLY_ENABLED !== 'true') throw new Error('Set COMMENT_AUTO_REPLY_ENABLED=true in .dev.vars, as in .dev.vars.example')
if (!devVars.STRIPE_AUTO_REPLY_ADDON_PRICE_ID) throw new Error('Set STRIPE_AUTO_REPLY_ADDON_PRICE_ID in .dev.vars to any price ID: the sign-off recordings seed the add-on')
if (devVars.TIKTOK_PUBLISH_ENABLED !== 'true') throw new Error('Set TIKTOK_PUBLISH_ENABLED=true in .dev.vars, as in .dev.vars.example')

const branch = execFileSync('git', ['branch', '--show-current'], { encoding: 'utf8' }).trim().replaceAll('/', '-')
const OUT = resolve(process.env.OUT ?? `.pr-artifacts/${branch}`)
mkdirSync(OUT, { recursive: true })
const raw = mkdtempSync(join(tmpdir(), 'glendy-record-'))
const DESKTOP = { width: 1280, height: 800 }
const STUDIO = FAKE_INSTAGRAM_ACCOUNTS.studio.id
const POST = fakeInstagramMedia('studio')[0].id

const fakes: { close: () => unknown }[] = []
const fakeIg = (path: string, params: Record<string, string> = {}) =>
  fetch(`http://localhost:${FAKE_META_PORT}${path}?${new URLSearchParams(params)}`, { method: 'POST' }).then((r) => r.json())
const comment = (text: string, from: string, username: string) =>
  fakeIg('/__fake/instagram/comment', { account: STUDIO, media: POST, from, username, text }) as Promise<{ commentId: string }>
const sends = async () => (await (await fetch(`http://localhost:${FAKE_META_PORT}/__fake/instagram/sends`)).json()) as { kind: string; commentId: string }[]

let serverLog = ''
let server: ChildProcess | undefined
const running = (p: ChildProcess) => p.exitCode === null && p.signalCode === null
/** `env` adds Worker vars, such as BILLING_ENABLED for the sign-off flows. */
async function startServer(env: Record<string, string> = {}) {
  // Another server answering there would be filmed instead of this one.
  if (await fetch(BASE).catch(() => null)) throw new Error(`${BASE} is already in use; stop that server first`)
  serverLog = ''
  const proc = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, ...env } })
  server = proc
  proc.stdout!.on('data', (d: Buffer) => (serverLog += d.toString()))
  proc.stderr!.on('data', (d: Buffer) => (serverLog += d.toString()))
  await until(
    'dev server',
    async () => {
      if (!running(proc)) throw new Error(`the dev server exited before it was ready (is ${BASE} already in use?)`)
      // Only once Vite says it listens: before that, a 200 would come from some other server.
      if (!serverLog.includes('Local:')) return null
      return (await fetch(BASE).catch(() => null))?.ok || null
    },
    60_000,
  )
}
/** Stops the dev server's whole process group, at once if a polite stop doesn't do it within five seconds. */
async function stopServer() {
  const proc = server
  if (!proc?.pid || !running(proc)) {
    server = undefined
    return
  }
  // `server` keeps pointing at it until it is gone, so the exit handler can still kill it.
  const exited = new Promise((r) => proc.once('exit', r))
  const kill = (signal: NodeJS.Signals) => {
    try {
      process.kill(-proc.pid!, signal)
    } catch {
      // Already gone.
    }
  }
  kill('SIGTERM')
  let timer: NodeJS.Timeout | undefined
  await Promise.race([exited, new Promise((r) => (timer = setTimeout(r, 5_000)))])
  clearTimeout(timer)
  if (running(proc)) {
    kill('SIGKILL')
    await exited
  }
  if (server === proc) server = undefined
}

// The flag-off flow rewrites .dev.vars; its original text stays in memory only, and goes back on every way out.
let devVarsOriginal: string | null = null
function restoreDevVars() {
  if (devVarsOriginal === null) return
  writeFileSync(DEV_VARS, devVarsOriginal)
  devVarsOriginal = null
}
process.on('exit', () => {
  restoreDevVars()
  if (server?.pid && running(server)) {
    try {
      process.kill(-server.pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
  rmSync(raw, { recursive: true, force: true })
})
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) process.on(signal, () => process.exit(code))

// Headless Chrome draws no pointer, so the page draws one: a dot that follows the pointer and shrinks on press.
const POINTER = `addEventListener('DOMContentLoaded', () => {
  const dot = document.createElement('div')
  const at = JSON.parse(sessionStorage.getItem('pointer') || '[-40,-40]')
  dot.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(239,68,68,.45);border:2px solid #fff;box-shadow:0 0 0 1.5px rgba(0,0,0,.35);transition:transform .12s'
  const place = (x, y) => { dot.style.left = x + 'px'; dot.style.top = y + 'px'; sessionStorage.setItem('pointer', JSON.stringify([x, y])) }
  place(at[0], at[1])
  document.documentElement.append(dot)
  addEventListener('pointermove', (e) => place(e.clientX, e.clientY), true)
  addEventListener('pointerdown', (e) => { place(e.clientX, e.clientY); dot.style.transform = 'scale(.55)' }, true)
  addEventListener('pointerup', () => (dot.style.transform = ''), true)
})`

const beat = (page: Page, ms = 900) => page.waitForTimeout(ms)

/** Glides the pointer to the middle of `target`, so a viewer sees where the click lands. Only for the film: when the
 *  page re-renders under it (a hydration mismatch regenerates the tree), the click that follows still retries. */
async function glide(page: Page, target: Locator) {
  try {
    await target.scrollIntoViewIfNeeded({ timeout: 5_000 })
    const box = await target.boundingBox()
    if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 })
  } catch {
    // The element moved; the click finds it again.
  }
  await beat(page, 250)
}
async function click(page: Page, target: Locator, after = 900) {
  await glide(page, target)
  await target.click()
  await beat(page, after)
}
async function type(page: Page, target: Locator, text: string, after = 500) {
  await glide(page, target)
  await target.fill('')
  await target.pressSequentially(text, { delay: 35 })
  await beat(page, after)
}

async function signUp(browser: Browser) {
  const context = await browser.newContext({ viewport: DESKTOP })
  const page = await context.newPage()
  const email = `record+${Date.now()}@example.com`
  await page.goto(`${BASE}/signup`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('record-password-123')
  const since = serverLog.length
  const create = page.getByRole('button', { name: 'Create account', exact: true })
  await until('Turnstile token', async () => ((await create.isEnabled()) ? true : null))
  await create.click()
  await page.getByText('Check your email').waitFor()
  const pattern = new RegExp(`To: ${email.replace(/[.+]/g, '\\$&')}\\s+Subject: Your sign-in code: (\\d{6})`)
  const code = await until('the emailed sign-in code', () => serverLog.slice(since).match(pattern)?.[1] ?? null)
  await page.getByLabel('Code').fill(code)
  await create.click()
  await skipWelcomeStory(page, BASE)
  await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill('Dana Kim')
  await page.getByRole('radio', { name: /Myself/ }).check()
  await pickOption(page, 'How did you hear about Glendy?', 'A friend or colleague')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill('Dana Kim')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/connect`)
  const tiktok = page.getByRole('region', { name: 'TikTok' })
  await hydrated(page, 'details summary')
  await tiktok.getByText('+ Add a TikTok account', { exact: true }).click()
  await tiktok.getByRole('button', { name: 'Continue to TikTok' }).click()
  await page.waitForURL((url) => url.port === String(FAKE_TIKTOK_PORT))
  await page.getByRole('button', { name: 'Authorize as @dana.kim' }).click()
  await tiktok.getByText('@dana.kim is connected.').waitFor()
  await hydrated(page, 'button')
  await page.getByRole('button', { name: 'Continue' }).click()
  // Onboarding ends on /mcp (#239).
  await page.waitForURL(`${BASE}/mcp`)
  const state = await context.storageState()
  await context.close()
  return state
}

/** Records one flow in a fresh signed-in context, then writes <name>.mp4 and <name>-preview.gif. */
async function record(browser: Browser, storageState: BrowserContextOptions['storageState'], name: string, flow: (page: Page) => Promise<void>) {
  console.log(`recording ${name}`)
  const context = await browser.newContext({ viewport: DESKTOP, storageState, recordVideo: { dir: raw, size: DESKTOP } })
  await context.addInitScript(POINTER)
  const page = await context.newPage()
  try {
    await flow(page)
    await beat(page, 1500)
  } finally {
    // Converted even when the flow fails, so the recording shows where it stopped.
    await context.close()
    const mp4 = join(OUT, `${name}.mp4`)
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', await page.video()!.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4])
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', 'fps=8,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer', join(OUT, `${name}-preview.gif`)])
  }
}

/** Pauses every brand's rules on the fake @dana.studio in local D1: one brand answers an account's comments, so a rule
 *  left on by another run would refuse this one's, and this run's would refuse the next verify:flow's. */
const pauseStudioRules = () =>
  d1Rows(
    `update reply_rule set status = 'paused' where status = 'active' and connection_id in
     (select c.id from social_connection c join social_account a on a.id = c.social_account_id
      where a.platform = 'instagram' and a.platform_account_id = '${STUDIO}')`,
  )

/** The Accounts sheet on /posts, open. */
async function openAccounts(page: Page) {
  await page.goto(`${BASE}/posts`)
  await hydrated(page, 'main button')
  await click(page, page.getByRole('button', { name: /^Accounts/ }), 1200)
  return page.getByRole('dialog')
}

async function main() {
  fakes.push(await startFakeTiktok())
  fakes.push(await startFakeMeta(FAKE_META_PORT, { appOrigin: BASE, appSecret: devVars.META_APP_SECRET ?? '' }))
  await startServer()
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const storageState = await signUp(browser)
    // One brand answers an account's comments, and every verify:flow run leaves an active rule on the fake @dana.studio.
    pauseStudioRules()

    await record(browser, storageState, 'a-connect-picker', async (page) => {
      const sheet = await openAccounts(page)
      const instagram = sheet.getByRole('region', { name: 'Instagram accounts' })
      await click(page, instagram.getByText('+ Add an Instagram account', { exact: true }), 1500)
      await click(page, instagram.getByRole('checkbox', { name: /^Manage comments/ }), 1500)
      await click(page, instagram.getByRole('button', { name: 'Continue to Instagram' }))
      await page.waitForURL((url) => url.port === String(FAKE_META_PORT))
      await beat(page, 1800)
      await click(page, page.getByLabel('@dana.studio'), 600)
      await click(page, page.getByRole('button', { name: 'Continue' }))
      await page.waitForURL((url) => url.origin === BASE && url.pathname === '/posts')
      await page.getByText('@dana.studio is connected.').waitFor()
      await beat(page, 2000)
      await page.goto(`${BASE}/replies`)
      await page.getByRole('listitem', { name: '@dana.studio' }).getByText('Replies on').waitFor()
      await beat(page, 2500)
    })

    await record(browser, storageState, 'b-rule', async (page) => {
      await page.goto(`${BASE}/replies`)
      await hydrated(page, 'main a')
      await click(page, page.getByRole('listitem', { name: '@dana.studio' }).getByRole('link', { name: 'New rule' }), 1500)
      await hydrated(page, 'main form input')
      await type(page, page.getByLabel('Keywords'), 'recipe')
      await type(page, page.getByLabel('Try a comment'), 'Recipe please!!', 1500)
      await type(page, page.getByLabel('Try a comment'), 'I made a recipe-ish thing', 1500)
      await type(page, page.getByLabel('Message'), 'Here’s the recipe, enjoy!')
      await type(page, page.getByLabel('Link (optional)'), 'https://glendy.ai/recipe', 2000)
      await click(page, page.getByRole('button', { name: 'Save rule' }), 1200)
      await page.waitForURL(`${BASE}/replies`)
      await page.getByRole('listitem', { name: 'Rule: All posts' }).waitFor()
      await beat(page, 2000)
    })

    await record(browser, storageState, 'c-comment-replies', async (page) => {
      await page.goto(`${BASE}/replies/activity`)
      await beat(page, 1500)
      const { commentId } = await comment('Recipe please!', '17841499999990001', 'maya_k')
      await until('the private message', async () => ((await sends()).some((s) => s.kind === 'private' && s.commentId === commentId) ? true : null), 30_000)
      await page.reload()
      await page.getByRole('listitem', { name: 'Comment by maya_k' }).getByText('Message sent').waitFor()
      await beat(page, 2500)
      await page.goto(`http://localhost:${FAKE_META_PORT}/__fake/instagram`)
      await beat(page, 3500)
      // Meta delivers the same webhook again: nothing more goes out.
      await fakeIg('/__fake/instagram/redeliver', { comment: commentId })
      await beat(page, 2000)
      await page.reload()
      await beat(page, 2500)
      await page.goto(`${BASE}/replies/activity`)
      await beat(page, 2500)
    })

    await record(browser, storageState, 'c2-add-edit-delete', async (page) => {
      const row = page.getByRole('listitem', { name: 'Comment by lena.b' })
      const onInstagram = async () => {
        await page.goto(`http://localhost:${FAKE_META_PORT}/__fake/instagram`)
        await beat(page, 2500)
        await page.goto(`${BASE}/replies/activity`)
        await hydrated(page, 'main button')
      }
      const { commentId } = await comment('Recipe please!', '17841499999990051', 'lena.b')
      await until('the reply', async () => ((await sends()).some((s) => s.kind === 'private' && s.commentId === commentId) ? true : null), 30_000)
      await onInstagram()
      await row.getByText('Replied').waitFor()
      await beat(page, 1500)
      await click(page, row.getByRole('button', { name: 'Edit' }), 1200)
      await type(page, row.getByLabel('Your reply'), 'Thanks, Lena! Check your messages.', 1500)
      await click(page, row.getByRole('button', { name: 'Reply' }), 2000)
      await onInstagram()
      await click(page, row.getByRole('button', { name: 'Delete' }), 1200)
      await click(page, row.getByRole('button', { name: 'Delete' }), 1500)
      await row.getByText('Reply deleted').waitFor()
      await beat(page, 1500)
      await onInstagram()
      await click(page, row.getByRole('button', { name: 'Reply' }), 800)
      await type(page, row.getByLabel('Your reply'), 'Enjoy the recipe!', 1000)
      await click(page, row.getByRole('button', { name: 'Reply' }), 2000)
      await onInstagram()
      await beat(page, 1500)
    })

    await record(browser, storageState, 'd-ask-first', async (page) => {
      await page.goto(`${BASE}/replies`)
      await hydrated(page, 'main a')
      await click(page, page.getByRole('listitem', { name: 'Rule: All posts' }).getByRole('link', { name: 'Edit' }), 1200)
      await hydrated(page, 'main form input')
      await click(page, page.getByRole('radio', { name: 'Ask first' }), 1200)
      await type(page, page.getByLabel('First message'), 'Want the recipe? Tap below.')
      await type(page, page.getByLabel('Button', { exact: true }), 'Send it')
      await type(page, page.getByLabel('Message with the link'), 'Here you go!')
      await type(page, page.getByLabel('Link button', { exact: true }), 'Open recipe', 2000)
      await click(page, page.getByRole('button', { name: 'Save rule' }), 1200)
      await page.waitForURL(`${BASE}/replies`)
      const { commentId } = await comment('recipe?', '17841499999990011', 'joe.r')
      await until('the button message', async () => ((await sends()).some((s) => s.kind === 'private' && s.commentId === commentId) ? true : null), 30_000)
      await page.goto(`${BASE}/replies/activity`)
      await page.getByRole('listitem', { name: 'Comment by joe.r' }).getByText('Waiting for a tap').waitFor()
      await beat(page, 2500)
      await page.goto(`http://localhost:${FAKE_META_PORT}/__fake/instagram`)
      await beat(page, 1500)
      await click(page, page.getByRole('button', { name: 'Tap “Send it”' }).last(), 1500)
      await until('the link message', async () => ((await sends()).some((s) => s.kind === 'link' && s.commentId === commentId) ? true : null), 30_000)
      await page.reload()
      await beat(page, 3000)
      await page.goto(`${BASE}/replies/activity`)
      await page.getByRole('listitem', { name: 'Comment by joe.r' }).getByText('Link sent').waitFor()
      await beat(page, 3000)
    })

    // The glendy.ai sign-off with billing on: locked on without a plan, off with one, back on once the plan lapses.
    await stopServer()
    await startServer({ BILLING_ENABLED: 'true' })
    const [owner] = d1Rows(
      `select b.id as brand, u.id as user from brand b join user u on u.id = b.owner_user_id where u.email like 'record+%' order by u.created_at desc limit 1`,
    )
    const plan = `sub_record_${Date.now()}`
    const signOff = (page: Page) => page.getByRole('checkbox', { name: /sent with glendy\.ai/ })
    async function editRule(page: Page) {
      await page.goto(`${BASE}/replies`)
      await hydrated(page, 'main a')
      await click(page, page.getByRole('listitem', { name: 'Rule: All posts' }).getByRole('link', { name: 'Edit' }), 1200)
      await hydrated(page, 'main form input')
    }
    /** A comment, then the fake's page with what went out for it. */
    async function commentAndShow(page: Page, from: string, username: string) {
      const { commentId } = await comment('Recipe please!', from, username)
      await until('the reply and message', async () => {
        const got = (await sends()).filter((s) => s.commentId === commentId)
        return got.some((s) => s.kind === 'public') && got.some((s) => s.kind === 'private') ? true : null
      }, 30_000)
      await page.goto(`http://localhost:${FAKE_META_PORT}/__fake/instagram`)
      await beat(page, 3500)
    }
    await record(browser, storageState, 'f-sign-off-free', async (page) => {
      await editRule(page)
      await glide(page, signOff(page))
      await beat(page, 1500)
      await glide(page, page.getByRole('link', { name: 'See plans' }))
      await beat(page, 2000)
      await commentAndShow(page, '17841499999990021', 'free.fan')
    })
    d1Rows(
      `insert into agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, quantity, auto_reply_addon, current_period_start, current_period_end, stripe_synced_at)
       values ('${plan}', '${owner.brand}', '${owner.user}', 'cus_${plan}', 'active', 1, 1, ${Date.now()}, ${Date.now() + 7 * 86_400_000}, ${Date.now()})`,
    )
    await record(browser, storageState, 'g-sign-off-paid', async (page) => {
      await editRule(page)
      await click(page, signOff(page), 2000)
      await click(page, page.getByRole('button', { name: 'Save rule' }), 1200)
      await page.waitForURL(`${BASE}/replies`)
      await commentAndShow(page, '17841499999990031', 'paid.fan')
      const [{ commentId }] = (await sends()).filter((s) => s.kind === 'private').slice(-1)
      await click(page, page.getByRole('button', { name: 'Tap “Send it”' }).last(), 1500)
      await until('the link message', async () => ((await sends()).some((s) => s.kind === 'link' && s.commentId === commentId) ? true : null), 30_000)
      await page.reload()
      await beat(page, 3500)
    })
    d1Rows(`update agent_call_subscription set status = 'canceled' where stripe_subscription_id = '${plan}'`)
    await record(browser, storageState, 'h-sign-off-lapsed', async (page) => {
      await commentAndShow(page, '17841499999990041', 'lapsed.fan')
      await editRule(page)
      await glide(page, signOff(page))
      await beat(page, 2500)
    })

    // The flag off: a second dev server reads a .dev.vars with COMMENT_AUTO_REPLY_ENABLED=false.
    await stopServer()
    const original = readFileSync(DEV_VARS, 'utf8')
    const flagOff = original.replace(/^\s*(?:export\s+)?COMMENT_AUTO_REPLY_ENABLED\s*=.*$/gm, 'COMMENT_AUTO_REPLY_ENABLED=false')
    if ((parseEnv(flagOff) as Record<string, string | undefined>).COMMENT_AUTO_REPLY_ENABLED !== 'false') throw new Error('Could not turn the flag off in .dev.vars')
    devVarsOriginal = original
    try {
      writeFileSync(DEV_VARS, flagOff)
      await startServer()
      await record(browser, storageState, 'e-flag-off', async (page) => {
        await page.goto(`${BASE}/posts`)
        await hydrated(page, 'main button')
        await beat(page, 2000)
        await page.goto(`${BASE}/replies`)
        await beat(page, 2500)
        const sheet = await openAccounts(page)
        const instagram = sheet.getByRole('region', { name: 'Instagram accounts' })
        await click(page, instagram.getByText('+ Add an Instagram account', { exact: true }), 2500)
      })
    } finally {
      await stopServer()
      restoreDevVars()
    }
    console.log(`recordings in ${OUT}`)
  } finally {
    await browser.close()
  }
}

try {
  await main()
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await stopServer()
  restoreDevVars()
  try {
    pauseStudioRules()
  } catch {
    console.error('Could not pause the recording rules on @dana.studio in local D1')
  }
  for (const fake of fakes) fake.close()
  rmSync(raw, { recursive: true, force: true })
}
