// Who PostHog thinks the user is, and what the Worker reports about work that ends in the background, on a fresh local
// Worker (port 3154, VERIFY_PORT to change) with a local capture receiver and the fake Meta server: one $identify per
// sign-in on any page, public ones included, an anonymous id after Log out, and mcp_client_authorized,
// post_publish_finished, auto_reply_sent and social_account_disconnected once each, on the browser's user id, from the
// real consent page, MCP endpoint, Workflows, webhook and cron. VERIFY_SHOTS=<dir> also saves screenshots, a recording
// and events.json. Exits non-zero at the first failed check.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { chromium, type Page } from 'playwright-core'
import { importKeyring, seal } from '../src/server/social/seal.ts'
import { FAKE_META_PORT, startFakeMeta } from './fake-meta.ts'
import { startReceiver, type Event } from './posthog-receiver.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { codeSentTo, d1Rows, finishWithAgent, hydrated, pickOption, shot, skipWelcomeStory, submitWhenTurnstileReady, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3154'}`
// posthog-js drops headless Chrome as a bot.
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
installFakeDevVarsForVerify(BASE)
const stateDir = (process.env.VERIFY_STATE ??= freshState(Date.now()))
const vars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string>
const meta = await startFakeMeta(FAKE_META_PORT, { appOrigin: BASE, appSecret: vars.META_APP_SECRET })
const SHOTS = process.env.VERIFY_SHOTS
const receiver = await startReceiver()
const { events } = receiver

let log = ''
const server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
  env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir, VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_local_receiver_only', VITE_PUBLIC_POSTHOG_HOST: receiver.url },
})
for (const s of [server.stdout, server.stderr]) s.on('data', (d: Buffer) => (log += d))

let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 600)}`}`)
  checks++
  console.log(`✓ ${what}`)
}
const distinct = (e: Event) => e.distinct_id ?? (e.properties.distinct_id as string | undefined)

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-blink-features=AutomationControlled'] })
try {
  await until('the local Worker', () => fetch(`${BASE}/`).then((r) => (r.ok ? true : null), () => null), 60_000)
  const page: Page = await (await browser.newContext({ userAgent: UA, ...(SHOTS && { recordVideo: { dir: SHOTS, size: { width: 1280, height: 720 } } }) })).newPage()

  const email = `posthog+${Date.now()}@example.com`
  await page.goto(`${BASE}/signup`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('verify-posthog-password-1')
  const since = log.length
  await submitWhenTurnstileReady(page, 'Create account')
  await page.getByText('Check your email').waitFor()
  await page.getByLabel('Code').fill(await codeSentTo(() => log, email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await skipWelcomeStory(page, BASE)
  const userId = String(d1Rows(`select id from user where email = '${email}'`)[0].id)
  const identifies = () => events.filter((e) => e.event === '$identify').map(distinct)
  await until('the $identify', () => (identifies().length ? true : null))

  await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill('Dana')
  await page.getByRole('radio', { name: /Myself/ }).check()
  await pickOption(page, 'How did you hear about Glendy?', 'Somewhere else')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/brand`)
  await hydrated(page, 'input[name=brandName]')
  await page.getByLabel('Brand name').fill('Dana Studio')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.waitForURL(`${BASE}/onboarding/connect`)

  await page.goto(`${BASE}/onboarding/brand`)
  await hydrated(page, 'button')
  await shot(page, '1-onboarding-signed-in')
  expect(JSON.stringify(identifies()) === JSON.stringify([userId]), 'sign-up through onboarding, a reload included, is one $identify', identifies())
  await page.getByRole('button', { name: 'Not you? Log out' }).click()
  await page.waitForURL(`${BASE}/`)
  // Back in with the same account, to finish.
  await page.goto(`${BASE}/login`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('verify-posthog-password-1')
  await submitWhenTurnstileReady(page, 'Log in')
  await page.waitForURL(`${BASE}/onboarding/connect`)
  await page.getByRole('button', { name: 'Skip for now' }).click()
  await finishWithAgent(page, BASE)
  // The app, page after page, a reload and a public page: signed in all along, so only the sign-in above identifies.
  const visit = async (path: string) => {
    const before = events.length
    await page.goto(`${BASE}${path}`)
    return until(`a $pageview of ${path}`, () => events.slice(before).find((e) => e.event === '$pageview' && e.properties.$current_url === `${BASE}${path}`) ?? null)
  }
  const nav = page.getByRole('navigation', { name: 'App' })
  for (const [link, path] of [['Posts', '/posts'], ['Content calendar', '/calendar'], ['Carousels', '/carousels']]) {
    await nav.getByRole('link', { name: link, exact: true }).click()
    await page.waitForURL((url) => url.pathname === path)
  }
  await visit('/posts')
  await visit('/privacy')
  expect(JSON.stringify(identifies()) === JSON.stringify([userId, userId]), 'logging back in is one more $identify, and the app, a reload and a public page add none', identifies())

  // The Google sign-up that stayed anonymous (GE-66): a session, but a browser PostHog doesn't know, on a public page.
  // Forgotten from a page without posthog-js, which would write its state back as the page unloads.
  await page.goto(`${BASE}/site.webmanifest`)
  await page.evaluate(() => localStorage.clear())
  await page.context().clearCookies({ name: /^ph_/ })
  const stranger = distinct(await visit('/'))
  expect(stranger !== userId, 'the browser is a stranger to PostHog again', stranger)
  await until('the $identify on the landing page', () => (identifies().length === 3 ? true : null))
  const stitched = events.filter((e) => e.event === '$identify')[2]
  expect(distinct(stitched) === userId && stitched.properties.$anon_distinct_id === stranger, 'a signed-in user on a public page, still anonymous to PostHog, is identified there, with that anonymous id', stitched)
  await page.reload()
  expect(distinct(await visit('/terms')) === userId && identifies().length === 3, "the public pages after it carry the user's id, without another $identify", identifies())

  // Approve an AI app on the consent page, as Claude's connector opens it.
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
    return (await res.json()) as Record<string, unknown>
  }
  const callback = 'http://127.0.0.1:9999/callback'
  const { client_id } = await post('/api/oauth/register', { client_name: 'Claude', redirect_uris: [callback] })
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  await page.route(`${callback}**`, (route) => route.fulfill({ body: 'Back in the AI app' }))
  await page.goto(`${BASE}/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: String(client_id), redirect_uri: callback, code_challenge: challenge, code_challenge_method: 'S256', scope: 'mcp offline_access', state: 's', resource: `${BASE}/api/mcp` })}`)
  await hydrated(page, 'main button, button')
  await shot(page, '2-approve-ai-app')
  await page.getByRole('button', { name: 'Allow' }).click()
  await page.waitForURL(`${callback}**`)
  const outcomes = () =>
    events
      .filter((e) => ['post_publish_finished', 'auto_reply_sent', 'social_account_disconnected', 'mcp_client_authorized'].includes(e.event))
      .map((e) => ({ event: e.event, distinct_id: distinct(e), properties: Object.fromEntries(Object.entries(e.properties).filter(([k]) => !k.startsWith('$') && k !== 'distinct_id')) }))
  const outcome = async (name: string, properties: Record<string, unknown>) => {
    const wanted = JSON.stringify([name, userId, Object.entries(properties).sort()])
    const matches = () => outcomes().filter((o) => JSON.stringify([o.event, o.distinct_id, Object.entries(o.properties).sort()]) === wanted).length
    await until(`${name} ${JSON.stringify(properties)}, among ${JSON.stringify(outcomes())}`, () => (matches() ? true : null), 60_000)
    expect(matches() === 1, `${name} ${JSON.stringify(properties)}, once, on the user's id`, outcomes())
  }
  await outcome('mcp_client_authorized', { client_name: 'claude' })
  const code = new URL(page.url()).searchParams.get('code')
  const { access_token } = await post('/api/oauth/token', { grant_type: 'authorization_code', code, client_id, redirect_uri: callback, code_verifier: verifier, resource: `${BASE}/api/mcp` })

  // An Instagram account whose token the fake issued, and a rule that answers comments in public.
  const STUDIO = '17841400123456789'
  const SCOPES = ['instagram_basic', 'instagram_content_publish', 'instagram_manage_insights', 'instagram_manage_comments', 'instagram_manage_messages']
  const fake = `http://localhost:${FAKE_META_PORT}`
  const decide = new URLSearchParams([['redirect_uri', 'http://localhost/cb'], ['state', 's'], ['instagram', 'studio'], ['continue', '1'], ...SCOPES.map((p) => ['permission', p])])
  const metaCode = new URL((await fetch(`${fake}/__fake/decide?${decide}`, { redirect: 'manual' })).headers.get('location')!).searchParams.get('code')!
  const token = ((await (await fetch(`${fake}/v27.0/oauth/access_token?${new URLSearchParams({ client_id: vars.META_APP_ID, client_secret: vars.META_APP_SECRET, redirect_uri: 'http://localhost/cb', code: metaCode })}`)).json()) as { access_token: string }).access_token
  const brandId = String(d1Rows(`select id from brand where owner_user_id = '${userId}'`)[0].id)
  d1Rows(`INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('ph_ig', 'instagram', '${STUDIO}', 'dana.studio')`)
  d1Rows(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES ('ph_c1', '${brandId}', 'ph_ig', 'instagram', 'active', '${SCOPES.join(' ')}', '${userId}', 0)`)
  d1Rows(`INSERT INTO connection_token (connection_id, access_token, issued_at) VALUES ('ph_c1', '${await seal(await importKeyring(vars.TOKEN_ENCRYPTION_KEY), token, 'ph_c1:access')}', 1)`)
  d1Rows(`INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, keywords, public_replies, status, created_by_user_id) VALUES ('ph_r1', '${brandId}', 'ph_c1', 'all_posts', 'keywords', '["link"]', '["verify private reply"]', 'active', '${userId}')`)
  const control = async (path: string, params: Record<string, string>) => fetch(`${fake}${path}?${new URLSearchParams(params)}`, { method: 'POST' })
  const comment = (from: string) => control('/__fake/instagram/comment', { account: STUDIO, media: '17841400123456789000', from, username: 'verify_private_fan', text: 'link, verify private comment' })
  const sweep = () => fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent('*/5 * * * *')}`)

  await page.goto(`${BASE}/posts`)
  await hydrated(page, 'main button')
  const mediaId = await page.evaluate(async (brand) => {
    const upload = '/src/components/composer/upload.ts'
    const { uploadBlob } = (await import(/* @vite-ignore */ upload)) as { uploadBlob: (...args: unknown[]) => Promise<string> }
    const canvas = Object.assign(document.createElement('canvas'), { width: 1080, height: 1350 })
    canvas.getContext('2d')!.fillRect(0, 0, 1080, 1350)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg'))
    return uploadBlob(brand, blob, { fileName: 'verify.jpg', contentType: 'image/jpeg', durationMs: null, width: 1080, height: 1350 }, new AbortController().signal, () => {})
  }, brandId)

  await post('/api/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'schedule_post', arguments: { mediaIds: [mediaId], caption: 'verify private caption', targets: [{ accountId: 'ph_ig' }] } } }, { authorization: `Bearer ${access_token}` })
  await outcome('post_publish_finished', { platform: 'instagram', status: 'published', scheduled: false, source: 'mcp' })
  await comment('17841499999980001')
  await outcome('auto_reply_sent', { platform: 'instagram', status: 'sent' })

  // From the web, for a few seconds from now: by then Instagram has refused the account's token.
  const due = Date.now() + 5000
  const scheduled = await page.evaluate(async (data) => {
    const publish = '/src/server/publish/functions.ts'
    const { publishPost } = (await import(/* @vite-ignore */ publish)) as { publishPost: (a: { data: unknown }) => Promise<{ ok: boolean }> }
    return publishPost({ data: { ...data, postId: crypto.randomUUID(), scheduledAt: new Date(data.scheduledAt), targets: [{ accountId: 'ph_ig', jobId: crypto.randomUUID(), settings: {} }] } })
  }, { brandId, mediaIds: [mediaId], caption: 'verify private caption', scheduledAt: due })
  expect(scheduled.ok, 'the web app schedules a post', scheduled)
  await control('/__fake/instagram/fail', { send: 'public', failure: 'auth' })
  await comment('17841499999980002')
  await outcome('auto_reply_sent', { platform: 'instagram', status: 'failed' })
  await outcome('social_account_disconnected', { platform: 'instagram', reason: 'token_revoked' })
  await until('the post to be due', () => (Date.now() > due ? true : null))
  await sweep()
  await outcome('post_publish_finished', { platform: 'instagram', status: 'failed', scheduled: true, source: 'web' })

  await page.goto(`${BASE}/posts`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: /^Accounts/ }).click()
  await page.getByRole('button', { name: 'Disconnect' }).click()
  await shot(page, '3-disconnect-account')
  await page.getByRole('button', { name: 'Disconnect' }).last().click()
  await page.getByText('Disconnected @dana.studio.').waitFor()
  await outcome('social_account_disconnected', { platform: 'instagram', reason: 'user_requested' })
  await sweep()
  await new Promise((r) => setTimeout(r, 1000))
  // One of them is the agent that onboarding connected.
  expect(outcomes().length === 8, 'after another cron sweep there are still eight outcome events', outcomes())
  expect(!['verify private', 'verify_private', email, token, String(access_token)].some((private_) => JSON.stringify(outcomes()).includes(private_)), 'no caption, comment, reply, username, email or token in them')
  console.log(JSON.stringify(outcomes(), null, 2))

  await page.goto(`${BASE}/posts`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: 'Log out' }).click()
  await page.waitForURL(`${BASE}/`)
  await page.getByRole('button', { name: 'Log out' }).waitFor({ state: 'detached' })
  await shot(page, '4-logged-out')
  const anonymous = distinct(await visit('/privacy'))
  expect(anonymous !== userId && identifies().length === 3, 'Log out in the app resets the browser, and nothing identifies the user again', identifies())
  if (SHOTS) writeFileSync(`${SHOTS}/events.json`, JSON.stringify({ browser: events.filter((e) => ['$identify', '$pageview'].includes(e.event)).map((e) => ({ event: e.event, distinct_id: distinct(e), url: e.properties.$current_url })), worker: outcomes() }, null, 2))

  await page.context().close()
  console.log(`PASS: ${checks} checks`)
} catch (error) {
  console.error(`events: ${JSON.stringify(events.map((e) => e.event))}`)
  console.error(log.split('\n').slice(-30).join('\n'))
  throw error
} finally {
  await browser.close()
  if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  receiver.close()
  meta.close()
  restoreDevVarsAfterVerify()
}
