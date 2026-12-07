// End-to-end proof of the auth and onboarding flow against a real local Worker.
// Starts its own `vite dev`, drives installed Chrome, reads OTP codes from the Email Service
// binding's local log, and checks D1 state with `wrangler d1 execute`.
// Usage: npm run verify:flow   (needs .dev.vars and `npm run db:migrate:local`)
import { execFileSync, spawn } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { chromium, type Locator, type Page } from 'playwright-core'
import { FAKE_AI_PORT, startFakeAi, type FakeAiRequest } from './fake-ai.ts'
import { heldInR2, transcript as chatLines, verifyEditor, verifyR2Cleared } from './verify-editor.ts'
import { verifyExportAndCaptions } from './verify-export.ts'
import { checksPassed, codeSentTo, d1Rows, expectEqual, hydrated, ok, r2Keys, r2Object, shot, shots, submitWhenTurnstileReady, pickOption, until } from './verify-harness.ts'
import { FAKE_APIFY_PORT, startFakeApify } from './fake-apify.ts'
import { FAKE_INSTAGRAM_ACCOUNTS, FAKE_META_PORT, FAKE_META_POSTS, FAKE_PAGES, fakeInstagramMedia, startFakeMeta, type FakeSend } from './fake-meta.ts'
import { FAKE_COVER, FAKE_TIKTOK_PORT, FAKE_TIKTOK_POSTS, fakeTiktokPostId, startFakeTiktok } from './fake-tiktok.ts'
import { landingCopy, siteConfig } from '../src/lib/site.ts'

// Better Auth rejects requests from any origin other than BETTER_AUTH_URL, so serve on exactly that.
const devVars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string | undefined>
const authUrl = devVars.BETTER_AUTH_URL?.trim()
if (!authUrl) throw new Error('BETTER_AUTH_URL missing from .dev.vars')
const BASE = new URL(authUrl).origin
const PORT = new URL(authUrl).port || '80'
if (devVars.TIKTOK_AUTH_ORIGIN !== `http://localhost:${FAKE_TIKTOK_PORT}`) {
  throw new Error('Point the TIKTOK_* values in .dev.vars at the fake TikTok server, as in .dev.vars.example')
}
if (devVars.TIKTOK_PUBLISH_ENABLED !== 'true') throw new Error('Set TIKTOK_PUBLISH_ENABLED=true in .dev.vars, as in .dev.vars.example')
if (devVars.COMMENT_AUTO_REPLY_ENABLED !== 'true') throw new Error('Set COMMENT_AUTO_REPLY_ENABLED=true in .dev.vars, as in .dev.vars.example')
if (!devVars.META_WEBHOOK_VERIFY_TOKEN) throw new Error('Set META_WEBHOOK_VERIFY_TOKEN in .dev.vars, as in .dev.vars.example')
if (devVars.META_AUTH_ORIGIN !== `http://localhost:${FAKE_META_PORT}`) {
  throw new Error('Point the META_* values in .dev.vars at the fake Meta server, as in .dev.vars.example')
}
// VERIFY_APIFY_URL: a public TikTok video or Instagram Reel to scrape with real Apify, which costs one actor run.
// The journey converts a fake post of the same platform pointed at that URL. Without it the processing runs against
// the fake Apify server and the fixture video.
const LIVE_APIFY_URL = process.env.VERIFY_APIFY_URL
const LIVE_PLATFORM = LIVE_APIFY_URL && /^https:\/\/www\.instagram\.com\/(reel|p)\//.test(LIVE_APIFY_URL) ? 'instagram' : 'tiktok'
if (LIVE_APIFY_URL) {
  if (LIVE_PLATFORM === 'tiktok' && !/^https:\/\/www\.tiktok\.com\/@[^/]+\/video\/\d+/.test(LIVE_APIFY_URL)) {
    throw new Error('VERIFY_APIFY_URL must be a TikTok video or an Instagram Reel URL')
  }
  if (devVars.APIFY_API_ORIGIN !== 'https://api.apify.com' || !devVars.APIFY_API_TOKEN || devVars.APIFY_API_TOKEN === 'fake-apify-token') {
    throw new Error('VERIFY_APIFY_URL needs APIFY_API_ORIGIN=https://api.apify.com and the real APIFY_API_TOKEN in .dev.vars')
  }
} else if (devVars.APIFY_API_ORIGIN !== `http://localhost:${FAKE_APIFY_PORT}`) {
  throw new Error('Point APIFY_API_ORIGIN in .dev.vars at the fake Apify server, as in .dev.vars.example')
}
// Model calls cost money, so verify never reaches a real gateway.
if (devVars.AI_GATEWAY_BASE_URL !== `http://localhost:${FAKE_AI_PORT}`) {
  throw new Error('Point AI_GATEWAY_BASE_URL in .dev.vars at the fake AI server, as in .dev.vars.example')
}
const fakeTiktok = await startFakeTiktok()
// Delivers signed Instagram webhooks to this app, as Meta would.
const fakeMeta = await startFakeMeta(FAKE_META_PORT, { appOrigin: BASE, appSecret: devVars.META_APP_SECRET ?? '' })
const fakeApify = await startFakeApify()
const fakeAi = await startFakeAi()
const STYLE_MARKER = `Verify style ${Date.now()}: one short line per slide.`
if (LIVE_APIFY_URL) console.log(`Real Apify: the post processing scrapes ${LIVE_APIFY_URL}`)
const run = Date.now()
const user = { email: `verify+${run}@example.com`, password: 'verify-password-123', name: 'Verify Person' }

let serverLog = ''
const server = spawn('npx', ['vite', 'dev', '--port', String(PORT), '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: true,
})
server.stdout.on('data', (d: Buffer) => (serverLog += d.toString()))
server.stderr.on('data', (d: Buffer) => (serverLog += d.toString()))

async function statusAndLocation(path: string, init?: RequestInit) {
  const res = await fetch(BASE + path, { redirect: 'manual', ...init })
  const location = res.headers.get('location')
  return { status: res.status, location: location && new URL(location, BASE).pathname, body: await res.text() }
}

async function landedOn(page: Page, path: string) {
  // Guards redirect during SSR (HTTP 307), so the URL is final once the document loads.
  // networkidle is unusable here: the Turnstile iframe keeps polling on guest pages.
  await page.goto(BASE + path, { waitUntil: 'load' })
  return new URL(page.url()).pathname
}

function serverFnUrl(file: string, exportName: string) {
  const id = Buffer.from(JSON.stringify({ file: `${file}?tss-serverfn-split`, export: exportName })).toString('base64url')
  return `/_serverFn/${id}`
}

async function logOut(page: Page) {
  await page.getByRole('button', { name: 'Log out' }).click()
  await page.waitForURL(`${BASE}/`)
}

function d1Profile(email: string) {
  return d1Rows(
    `select u.email_verified as verified, p.display_name as name, p.use_case as useCase, p.referral_source as heardFrom, p.product_updates as updates, p.onboarding_completed_at is not null as completed, (select group_concat(b.name) from brand b where b.owner_user_id = u.id) as brands from user u left join profile p on p.user_id = u.id where u.email = '${email}'`,
  )[0]
}

/** A 4-second 720x1280 H.264 MP4, recorded from a canvas in the page, so the repo holds no video fixture. */
async function sampleVideo(page: Page) {
  const base64 = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 720, height: 1280 })
    const context = canvas.getContext('2d')!
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/mp4;codecs=avc1.42E01F', videoBitsPerSecond: 400_000 })
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => chunks.push(e.data)
    let frame = 0
    const timer = setInterval(() => {
      context.fillStyle = `hsl(${(frame++ * 3) % 360} 70% 60%)`
      context.fillRect(0, 0, 720, 1280)
    }, 1000 / 30)
    recorder.start()
    await new Promise((resolve) => setTimeout(resolve, 4000))
    const stopped = new Promise((resolve) => (recorder.onstop = resolve))
    recorder.stop()
    await stopped
    clearInterval(timer)
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    return btoa(binary)
  })
  return Buffer.from(base64, 'base64')
}

/** A 1080x1350 PNG drawn in the page. */
/** get_style's answer in the fake AI's latest draft turn: whether it holds the marker in its instruction tags, and its reference image count. */
async function lastDraftStyle() {
  const requests = (await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as FakeAiRequest[]
  const draft = requests.filter((r): r is Extract<FakeAiRequest, { provider: 'anthropic' }> => r.provider === 'anthropic' && r.agent === 'draft').at(-1)
  const guidance = draft?.style?.includes(`<style_instructions>\n${STYLE_MARKER}\n</style_instructions>`) ? 'guidance' : 'no guidance'
  return `${guidance} + ${draft?.styleImages} image`
}

async function samplePng(page: Page) {
  const base64 = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1080, height: 1350 })
    const context = canvas.getContext('2d')!
    context.fillStyle = '#548CFF'
    context.fillRect(0, 0, 1080, 1350)
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ''
    for (const b of bytes) binary += String.fromCharCode(b)
    return btoa(binary)
  })
  return Buffer.from(base64, 'base64')
}

async function main() {
  await until('dev server', async () => (await fetch(BASE).catch(() => null))?.ok || null, 60_000)
  console.log(`dev server up on ${BASE}`)

  console.log('\nServer-side guards and auth hardening')
  const landing = await statusAndLocation('/')
  expectEqual('landing renders', landing.status, 200)
  expectEqual('landing has the waitlist form', landing.body.includes('id="waitlist"'), true)
  expectEqual('anonymous /posts redirects to /login', (await statusAndLocation('/posts')).location, '/login')
  expectEqual('anonymous /onboarding redirects to /login', (await statusAndLocation('/onboarding')).location, '/login')
  const noCaptcha = await statusAndLocation('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: `bot+${run}@example.com`, password: user.password, name: '' }),
  })
  expectEqual('direct password sign-up endpoint is disabled', noCaptcha.status, 404)
  for (const path of ['/send-verification-email', '/email-otp/verify-email', '/email-otp/request-password-reset', '/forget-password/email-otp']) {
    const res = await statusAndLocation(`/api/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email: user.email, otp: '000000', type: 'email-verification' }),
    })
    expectEqual(`unused code-sending endpoint ${path} is disabled`, res.status, 404)
  }
  const sendWithoutCaptcha = await statusAndLocation('/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: user.email, type: 'sign-in' }),
  })
  expectEqual('sending a code without a Turnstile token is rejected', `${sendWithoutCaptcha.status} ${JSON.parse(sendWithoutCaptcha.body).code}`, '400 MISSING_RESPONSE')
  const crossSite = await statusAndLocation(serverFnUrl('/src/server/onboarding.ts', 'completeOnboarding_createServerFn_handler'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
    body: '{}',
  })
  expectEqual('cross-site server function call is blocked by CSRF middleware', `${crossSite.status} ${crossSite.body}`, '403 Forbidden')
  const googleConfigured = Boolean(devVars.GOOGLE_CLIENT_ID?.trim() && devVars.GOOGLE_CLIENT_SECRET?.trim())
  expectEqual(
    `Google button ${googleConfigured ? 'shown' : 'hidden'} to match .dev.vars`,
    (await statusAndLocation('/login')).body.includes('Continue with Google'),
    googleConfigured,
  )

  console.log('\nBrand assets and social tags')
  const headTags = [
    '<link rel="icon" href="/favicon.ico" sizes="any"/>',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>',
    '<link rel="manifest" href="/site.webmanifest"/>',
    '<meta name="theme-color" content="#548CFF"/>',
    `<title>${siteConfig.name}</title>`,
    `<meta property="og:site_name" content="${siteConfig.name}"/>`,
    '<meta property="og:image" content="https://glendy.ai/og-image.png"/>',
    '<meta name="twitter:card" content="summary_large_image"/>',
  ]
  expectEqual('landing head has icon, manifest, theme, OG and Twitter tags', headTags.filter((t) => !landing.body.includes(t)).join(' '), '')
  expectEqual('landing shows the Glendy mascot', landing.body.includes('data-mood="idle"'), true)
  const assets: Array<[string, string]> = [
    ['/favicon.ico', 'image/x-icon'],
    ['/favicon-32.png', 'image/png'],
    ['/apple-touch-icon.png', 'image/png'],
    ['/android-chrome-512x512.png', 'image/png'],
    ['/site.webmanifest', 'application/manifest+json'],
    ['/og-image.png', 'image/png'],
    ['/brand/glendy-1024.png', 'image/png'],
  ]
  for (const [path, type] of assets) {
    const res = await fetch(BASE + path)
    expectEqual(`${path} serves ${type}`, `${res.status} ${res.headers.get('content-type')}`, `200 ${type}`)
  }

  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    // VERIFY_VIDEO=<dir>: records the main page there as webm, and stamps each line of output with the video's time,
    // so a PR can cut the clip of the flow it changed.
    const recording = process.env.VERIFY_VIDEO
    const page = await (await browser.newContext(recording ? { recordVideo: { dir: recording, size: { width: 1280, height: 720 } } } : {})).newPage()
    if (recording) {
      const start = Date.now()
      const log = console.log
      // A section's title starts with a blank line, which goes before the stamp.
      console.log = (first?: unknown, ...rest: unknown[]) => {
        const gap = typeof first === 'string' && first.startsWith('\n')
        log(`${gap ? '\n' : ''}[${((Date.now() - start) / 1000).toFixed(1)}s]`, gap ? first.slice(1) : first, ...rest)
      }
    }

    console.log('\nWaitlist: join from the landing page, twice')
    const waitlister = `waitlist+${run}@example.com`
    const confirmations = () => [...serverLog.matchAll(new RegExp(`To: ${waitlister.replace(/[.+]/g, '\\$&')}\\s+Subject: You're on the ${siteConfig.name} waitlist`, 'g'))].length
    for (const typed of [waitlister.toUpperCase(), waitlister]) {
      await page.goto(BASE)
      const form = page.locator('#waitlist')
      await form.getByLabel(landingCopy.waitlist.label).fill(typed)
      const join = form.getByRole('button', { name: landingCopy.waitlist.cta })
      await until('Turnstile token for the waitlist', async () => ((await join.isEnabled()) ? true : null))
      await join.click()
      await page.getByRole('status').filter({ hasText: landingCopy.waitlist.joined }).waitFor()
      await until('the waitlist confirmation email', () => (confirmations() ? true : null))
    }
    await shots(page, 'landing-joined')
    ok('joining the waitlist shows the joined message')
    expectEqual('the waitlist keeps one row, lowercased, from the hero form', JSON.stringify(d1Rows(`select email, source from waitlist where lower(email) = '${waitlister}'`)), JSON.stringify([{ email: waitlister, source: 'hero' }]))
    expectEqual('joining again sends no second confirmation email', confirmations(), 1)

    console.log('\nNew user: sign up -> verify email -> onboarding -> app')
    await page.goto(`${BASE}/signup`)
    await shots(page, 'signup')
    await page.getByLabel('Email').fill(user.email)
    await page.getByLabel('Password').fill(user.password)
    let since = serverLog.length
    await submitWhenTurnstileReady(page, 'Create account')
    await page.getByText('Check your email').waitFor()
    const signupCode = await codeSentTo(() => serverLog, user.email, since)
    ok(`sign-up code sent through EMAIL binding (code ${signupCode})`)
    expectEqual('no account exists until the email is proven', d1Profile(user.email), undefined)
    await page.getByLabel('Code').fill(signupCode)
    await page.getByRole('button', { name: 'Create account' }).click()
    await page.waitForURL(`${BASE}/onboarding/you`)
    ok('new user lands on /onboarding/you after entering the code')
    expectEqual('unfinished user is sent from /posts to step 1', await landedOn(page, '/posts'), '/onboarding/you')
    expectEqual('unfinished user is sent from /login to step 1', await landedOn(page, '/login'), '/onboarding/you')
    expectEqual('step 1 user cannot skip ahead to connect', await landedOn(page, '/onboarding/connect'), '/onboarding/you')

    await hydrated(page, 'input[name=displayName]')
    await shots(page, 'onboarding-you')
    await page.getByLabel('Your name').fill(user.name)
    await page.getByRole('radio', { name: /Creators or brands I manage/ }).check()
    await pickOption(page, 'How did you hear about Glendy?', 'A friend or colleague')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL(`${BASE}/onboarding/brand`)
    ok('About you saves and moves to the brand step')
    expectEqual('a reload resumes on the brand step', await landedOn(page, '/onboarding'), '/onboarding/brand')
    expectEqual('brand step user cannot skip ahead to connect', await landedOn(page, '/onboarding/connect'), '/onboarding/brand')

    await hydrated(page, 'input[name=brandName]')
    await shots(page, 'onboarding-brand')
    expectEqual('a manager starts with an empty brand name', await page.getByLabel('Brand name').inputValue(), '')
    await page.getByLabel('Brand name').fill('First Name')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL(`${BASE}/onboarding/connect`)
    await page.getByRole('button', { name: 'Back' }).click()
    await page.waitForURL(`${BASE}/onboarding/brand`)
    await hydrated(page, 'input[name=brandName]')
    expectEqual('Back shows the saved brand name', await page.getByLabel('Brand name').inputValue(), 'First Name')
    await page.getByLabel('Brand name').fill(`${user.name} Studio`)
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL(`${BASE}/onboarding/connect`)
    await page.getByText(`Connect ${user.name} Studio's accounts`).waitFor()
    await shots(page, 'onboarding-connect')
    ok('renaming on the way back keeps one brand and shows the new name')

    console.log('\nConnecting TikTok (fake TikTok server)')
    await page.getByRole('button', { name: 'Skip for now' }).waitFor()
    ok('with no account connected yet, the connect step offers Skip for now')

    const tiktok = page.getByRole('region', { name: 'TikTok' })
    const backOnConnect = (url: URL) => url.origin === BASE && url.pathname === '/onboarding/connect'
    /** Opens the card's picker, sets what glendy may do, and continues to the platform. A platform with one selection
     *  (Pages) has a plain link instead. */
    async function startPicked(region: ReturnType<Page['getByRole']>, add: string, platform: string, set: Record<string, boolean> = {}) {
      const link = region.getByRole('link', { name: add, exact: true })
      if (await link.count()) return link.click()
      await region.getByText(add, { exact: true }).click()
      for (const [label, on] of Object.entries(set)) await region.getByRole('checkbox', { name: new RegExp(`^${label}`) }).setChecked(on)
      await region.getByRole('button', { name: `Continue to ${platform}` }).click()
    }
    async function connectTiktok(choose: (fake: Page) => Promise<void>, set: Record<string, boolean> = {}) {
      await startPicked(tiktok, '+ Add a TikTok account', 'TikTok', set)
      await page.waitForURL((url) => url.port === String(FAKE_TIKTOK_PORT))
      await choose(page)
      await page.waitForURL(backOnConnect)
    }
    await tiktok.getByText('+ Add a TikTok account', { exact: true }).click()
    expectEqual(
      'the TikTok picker offers viewing and posting, both on, and no comment replies',
      await tiktok.getByRole('checkbox').evaluateAll((boxes) =>
        boxes.map((b) => `${b.closest('label')?.querySelector('.font-medium')?.textContent}:${(b as HTMLInputElement).checked}`).join(', '),
      ),
      'View posts:true, Publish posts:true',
    )
    await tiktok.getByRole('checkbox', { name: /^View posts/ }).uncheck()
    await tiktok.getByRole('checkbox', { name: /^Publish posts/ }).uncheck()
    await tiktok.getByText('Pick at least one.').waitFor()
    expectEqual('an empty selection turns Continue off', await tiktok.getByRole('button', { name: 'Continue to TikTok' }).isDisabled(), true)
    await tiktok.getByRole('checkbox', { name: /^View posts/ }).check()
    await tiktok.getByRole('checkbox', { name: /^Publish posts/ }).check()
    await shots(page, 'onboarding-connect-picker')
    await tiktok.getByText('+ Add a TikTok account', { exact: true }).click()
    let tiktokScope = ''
    await connectTiktok(async (fake) => {
      tiktokScope = new URL(fake.url()).searchParams.get('scope') ?? ''
      await fake.getByRole('button', { name: 'Cancel' }).click()
    }, { 'Publish posts': false })
    expectEqual('turning posting off asks TikTok for the viewing scopes only', tiktokScope, 'user.info.basic,user.info.profile,user.info.stats,video.list')
    await tiktok.getByText('No problem. You can connect TikTok anytime.').waitFor()
    ok('cancelling on TikTok shows the neutral message')
    await connectTiktok(async (fake) => {
      tiktokScope = new URL(fake.url()).searchParams.get('scope') ?? ''
      await fake.getByRole('button', { name: 'Cancel' }).click()
    }, { 'View posts': false })
    expectEqual('posting only asks TikTok for posting and the basic profile, nothing to read videos', tiktokScope, 'user.info.basic,video.publish,video.upload')
    await connectTiktok(async (fake) => {
      await fake.getByLabel('user.info.basic').uncheck()
      await fake.getByRole('button', { name: 'Authorize as @dana.kim' }).click()
    })
    await tiktok.getByText(/glendy needs your basic TikTok profile to know which account this is/i).waitFor()
    ok('unticking the basic profile, which says which account it is, is refused with the missing-scope message')
    const connectedAt = Date.now()
    await connectTiktok((fake) => fake.getByRole('button', { name: 'Authorize as @dana.kim' }).click())
    await tiktok.getByText('@dana.kim is connected.').waitFor()
    await tiktok.getByText('48.2K followers').waitFor()
    ok('connecting @dana.kim lists it with its follower count')
    const [token] = d1Rows(
      `select t.access_token as access, t.refresh_token as refresh, c.status, c.scopes, a.platform_account_id as unionId, a.app_user_id as openId
       from connection_token t join social_connection c on c.id = t.connection_id join social_account a on a.id = c.social_account_id
       join brand b on b.id = c.brand_id join user u on u.id = b.owner_user_id where u.email = '${user.email}'`,
    )
    expectEqual(
      'D1 holds an active connection keyed on union_id, with sealed tokens',
      JSON.stringify({ ...token, access: String(token.access).slice(0, 3), refresh: String(token.refresh).slice(0, 3) }),
      JSON.stringify({
        access: 'v1.',
        refresh: 'v1.',
        status: 'active',
        scopes: 'user.info.basic user.info.profile user.info.stats video.list video.publish video.upload',
        unionId: 'union-dana',
        openId: 'open-dana',
      }),
    )
    // The hub is shared across verify runs, so count only this run's sync: the snapshots taken at its start time.
    const imported = await until(
      'the first sync of @dana.kim',
      () => {
        const [row] = d1Rows(
          `select a.last_synced_at as syncedAt, a.bio, a.following_count as following, a.likes_count as likes,
             a.post_count as postCount, (select count(*) from post p where p.social_account_id = a.id) as posts,
             (select count(*) from post p where p.social_account_id = a.id and p.cover_key is not null) as covers,
             (select count(*) from post_metric_snapshot s join post p on p.id = s.post_id
              where p.social_account_id = a.id and s.captured_at >= ${connectedAt}) as postSnapshots,
             (select count(*) from account_metric_snapshot m
              where m.social_account_id = a.id and m.captured_at >= ${connectedAt}) as accountSnapshots
           from social_account a where a.platform_account_id = 'union-dana'`,
        )
        return Number(row?.syncedAt) > connectedAt ? row : null
      },
      60_000,
    )
    expectEqual(
      'the first sync imports the full profile and all 45 videos, with a stored cover and a metrics snapshot each',
      JSON.stringify({ ...imported, syncedAt: undefined }),
      JSON.stringify({
        bio: 'Dana Kim makes videos',
        following: 120,
        likes: 482_000,
        postCount: 45,
        posts: 45,
        covers: 45,
        postSnapshots: 45,
        accountSnapshots: 1,
      }),
    )
    const [{ key }] = d1Rows(`select cover_key as key from post where cover_key is not null limit 1`)
    const cover = execFileSync('npx', ['wrangler', 'r2', 'object', 'get', `glendy-media/${String(key)}`, '--local', '--pipe'])
    expectEqual('the cover is stored in the local R2 bucket under the post\'s key', cover.equals(FAKE_COVER), true)
    await connectTiktok((fake) => fake.getByRole('button', { name: 'Authorize as @dana.kim' }).click())
    await tiktok.getByText('@dana.kim is already connected to this brand.').waitFor()
    ok('connecting the same account again keeps one connection')
    let callbackUrl = ''
    page.on('request', (r) => {
      if (r.url().startsWith(`${BASE}/api/auth/tiktok/callback`)) callbackUrl = r.url()
    })
    await connectTiktok(async (fake) => {
      await fake.getByLabel('video.publish').uncheck()
      await fake.getByRole('button', { name: 'Authorize as @dana.cooks' }).click()
    })
    await tiktok.getByText('@dana.cooks is connected.').waitFor()
    ok('unticking video.publish still connects, because posting is optional')
    expectEqual('a second TikTok account becomes a second connection', await tiktok.getByRole('listitem').count(), 2)
    await page.goto(callbackUrl)
    await page.waitForURL(backOnConnect)
    await tiktok.getByText('That connection attempt expired. Try again.').waitFor()
    ok('replaying a used callback URL is refused as expired')
    expectEqual(
      'D1 still has exactly two live TikTok connections',
      d1Rows(`select count(*) as n from social_connection c join brand b on b.id = c.brand_id join user u on u.id = b.owner_user_id where u.email = '${user.email}' and c.status = 'active'`)[0].n,
      2,
    )

    console.log('\nConnecting Instagram and Facebook Pages (fake Meta server)')
    const metaConnectedAt = Date.now()
    // Hubs are shared across verify runs, so count only this run's snapshots. Connecting an account again starts
    // another import, so views come from the latest one.
    const metaImport = (platformAccountId: string) =>
      until(
        `the import of ${platformAccountId}`,
        () => {
          const [row] = d1Rows(
            `select a.last_synced_at as syncedAt, (select count(*) from post p where p.social_account_id = a.id) as posts,
               (select count(*) from post p where p.social_account_id = a.id and p.cover_key is not null) as covers,
               (select count(distinct s.post_id) from post_metric_snapshot s join post p on p.id = s.post_id
                where p.social_account_id = a.id and s.captured_at >= ${metaConnectedAt}) as snapshots,
               (select sum(s.view_count) from post_metric_snapshot s join post p on p.id = s.post_id
                where p.social_account_id = a.id and s.captured_at = (select max(s2.captured_at) from post_metric_snapshot s2
                  join post p2 on p2.id = s2.post_id where p2.social_account_id = a.id)) as views,
               (select group_concat(distinct p.media_type || ':' || coalesce(p.surface, '-')) from post p where p.social_account_id = a.id) as kinds
             from social_account a where a.platform_account_id = '${platformAccountId}'`,
          )
          return Number(row?.syncedAt) > metaConnectedAt
            ? { ...row, syncedAt: undefined, kinds: String(row.kinds).split(',').sort().join(',') }
            : null
        },
        60_000,
      )
    async function connectMeta(card: string, link: string, choose: (fake: Page) => Promise<void>, set: Record<string, boolean> = {}) {
      await startPicked(page.getByRole('region', { name: card }), link, card, set)
      await page.waitForURL((url) => url.port === String(FAKE_META_PORT))
      await choose(page)
      await page.waitForURL(backOnConnect)
    }
    const instagram = page.getByRole('region', { name: 'Instagram' })
    const facebook = page.getByRole('region', { name: 'Facebook' })
    const connectionGrant = (handle: string) =>
      d1Rows(
        `select c.scopes, (select group_concat(f.feature, ' ') from (select feature from social_connection_feature
           where connection_id = c.id order by feature) f) as features, c.replies_subscription_pending as pending
         from social_connection c join social_account a on a.id = c.social_account_id join brand b on b.id = c.brand_id
         join user u on u.id = b.owner_user_id where u.email = '${user.email}' and a.handle = '${handle}' and c.status = 'active'`,
      )
    const fakeConfig = async (fake: Page) => {
      const config = /config_id: (\S+)/.exec(await fake.locator('p').first().textContent() ?? '')?.[1]
      const permissions = await fake.getByRole('group', { name: 'Permissions' }).getByRole('checkbox').evaluateAll((b) => b.map((x) => (x as HTMLInputElement).value))
      return `${config}: ${permissions.join(' ')}`
    }
    let shown = ''
    await connectMeta('Instagram', '+ Add an Instagram account', async (fake) => {
      shown = await fakeConfig(fake)
      await shots(fake, 'meta-consent-view-only')
      await fake.getByRole('button', { name: 'Cancel' }).click()
    }, { 'Publish posts': false })
    expectEqual('view only asks Meta for the view configuration, without posting', shown, 'fake-instagram-view-config: instagram_basic instagram_manage_insights')
    await instagram.getByText('No problem. You can connect Instagram anytime.').waitFor()
    ok('cancelling on Meta shows the neutral message')
    await connectMeta('Instagram', '+ Add an Instagram account', async (fake) => {
      shown = await fakeConfig(fake)
      await fake.getByRole('button', { name: 'Cancel' }).click()
    }, { 'Manage comments': true })
    expectEqual(
      'picking all three asks for their own configuration, the only kind that holds the comment and message permissions',
      shown,
      'fake-instagram-view-publish-comments-config: instagram_basic instagram_content_publish instagram_manage_insights instagram_manage_comments instagram_manage_messages',
    )
    await instagram.getByText('+ Add an Instagram account', { exact: true }).click()
    expectEqual(
      'on Instagram View posts is always on: ticked, locked, and labelled so; Publish posts and Manage comments stay choices',
      await instagram.getByRole('group').getByRole('checkbox').evaluateAll((boxes) =>
        boxes.map((b) => `${b.closest('label')?.querySelector('.font-medium')?.parentElement?.firstChild?.textContent}:${(b as HTMLInputElement).checked}:${(b as HTMLInputElement).disabled}`).join(', '),
      ),
      'View posts:true:true, Publish posts:true:false, Manage comments:false:false',
    )
    await instagram.getByText('Always on').waitFor()
    await instagram.getByRole('checkbox', { name: /^Manage comments/ }).check()
    await shots(page, 'onboarding-connect-picker-instagram')
    await instagram.getByRole('checkbox', { name: /^Manage comments/ }).uncheck()
    await instagram.getByText('+ Add an Instagram account', { exact: true }).click()
    await connectMeta('Instagram', '+ Add an Instagram account', (fake) => fake.getByRole('button', { name: 'Continue' }).click())
    await instagram.getByText(/No Instagram account was shared/).waitFor()
    ok('a login that shares no Instagram account says so')
    await connectMeta('Instagram', '+ Add an Instagram account', async (fake) => {
      await fake.getByLabel('@dana.studio').check()
      await fake.getByLabel('@dana.makes').check()
      await fake.getByRole('button', { name: 'Continue' }).click()
    })
    await instagram.getByText('@dana.studio and @dana.makes are connected.').waitFor()
    await instagram.getByText('12.3K followers').waitFor()
    ok('one Meta login connects both shared Instagram accounts')
    const igRows = d1Rows(
      `select a.platform_account_id as id, a.handle, c.status, c.scopes, substr(t.access_token, 1, 3) as access,
         t.access_expires_at as expires, t.refresh_token as refresh
       from social_account a join social_connection c on c.social_account_id = a.id join connection_token t on t.connection_id = c.id
       join brand b on b.id = c.brand_id join user u on u.id = b.owner_user_id where u.email = '${user.email}' and a.platform = 'instagram'
       order by a.handle desc`,
    )
    expectEqual(
      'D1 holds each Instagram account under its full 17-digit id, with a sealed non-expiring token',
      JSON.stringify(igRows),
      JSON.stringify(
        [
          ['17841400123456789', 'dana.studio'],
          ['17841400123456790', 'dana.makes'],
        ].map(([id, handle]) => ({
          id,
          handle,
          status: 'active',
          scopes: 'instagram_basic instagram_manage_insights instagram_content_publish',
          access: 'v1.',
          expires: null,
          refresh: null,
        })),
      ),
    )
    await connectMeta('Instagram', '+ Add an Instagram account', async (fake) => {
      await fake.getByLabel('@dana.studio').check()
      await fake.getByRole('button', { name: 'Continue' }).click()
    })
    await instagram.getByText('@dana.studio is already connected to this brand.').waitFor()
    ok('sharing the same Instagram account again keeps one connection')
    await connectMeta('Instagram', '+ Add an Instagram account', async (fake) => {
      await fake.getByLabel('@dana.makes').check()
      await fake.getByLabel('instagram_content_publish').uncheck()
      await fake.getByRole('button', { name: 'Continue' }).click()
    })
    await instagram
      .getByText(`Instagram didn't give ${siteConfig.name} Publish posts, so it's off. Try again and keep everything it lists switched on.`)
      .waitFor()
    ok('a reconnect that leaves out a picked feature says so on return')
    expectEqual(
      'a partial grant on a reconnect replaces the stored scopes (flag on) and keeps the picked features',
      JSON.stringify(connectionGrant('dana.makes').map(({ pending, ...rest }) => rest)),
      JSON.stringify([{ scopes: 'instagram_basic instagram_manage_insights', features: 'publish view' }]),
    )
    await connectMeta('Facebook', '+ Add a Facebook Page', (fake) => fake.getByRole('button', { name: 'Continue' }).click())
    await facebook.getByText("Dana's Bakery is connected.").waitFor()
    await facebook.getByText('5.4K followers').waitFor()
    ok('connecting a Facebook Page lists it with its follower count')
    expectEqual(
      'connecting imports all 30 @dana.studio posts with covers and insight snapshots',
      JSON.stringify(await metaImport('17841400123456789')),
      JSON.stringify({ posts: 30, covers: 30, snapshots: 30, views: 46_500, kinds: 'carousel:feed,image:feed,video:reel' }),
    )
    expectEqual(
      'the second shared Instagram account is imported too',
      JSON.stringify(await metaImport('17841400123456790')),
      JSON.stringify({ posts: 3, covers: 3, snapshots: 3, views: 600, kinds: 'carousel:feed,image:feed,video:reel' }),
    )
    expectEqual(
      'connecting a Page imports its posts with their media types, and covers where the post has a picture',
      JSON.stringify(await metaImport('61550000000001')),
      JSON.stringify({ posts: 4, covers: 2, snapshots: 4, views: null, kinds: 'carousel:-,image:-,link:-,text:-' }),
    )

    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL(`${BASE}/posts`)
    await page.getByRole('heading', { name: 'Posts' }).waitFor()
    await page.getByText(`${user.name} Studio`).waitFor()
    await shots(page, 'analytics')
    ok('finishing onboarding lands on /posts for the brand')
    expectEqual(
      'the analytics page lists every connected account with its newest posts, 24 at most',
      await page.getByRole('region').evaluateAll((sections) =>
        sections.map((s) => `${s.getAttribute('aria-label')}:${s.querySelectorAll('li').length}`).join(','),
      ),
      "TikTok @dana.kim:24,TikTok @dana.cooks:3,Instagram @dana.studio:24,Instagram @dana.makes:3,Facebook Dana's Bakery:4",
    )
    const covers = await page.locator('main li img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('src')!))
    const coverStatuses = await Promise.all(covers.map((src) => page.request.get(`${BASE}${src}`).then((r) => r.status())))
    expectEqual(
      'every post cover on the page is served from R2 to its owner',
      covers.length > 0 && coverStatuses.every((s) => s === 200),
      true,
    )
    expectEqual(
      'a cover is not served without a session',
      (await fetch(`${BASE}${covers[0]}`)).status,
      404,
    )

    const convertState = (region: string) =>
      page.getByRole('region', { name: region }).locator('li').evaluateAll((cards) =>
        cards.map((li) => {
          const button = li.querySelector<HTMLAnchorElement | HTMLButtonElement>('a[href^="/carousels/new"], button')
          const reason = button?.getAttribute('aria-describedby')
          return `${button?.textContent}${button instanceof HTMLButtonElement && button.disabled ? ' (disabled)' : ''}${reason ? `: ${document.getElementById(reason)?.textContent}` : ''}`
        }),
      )
    expectEqual(
      'a video post card on /posts offers Convert to carousel',
      (await convertState('TikTok @dana.kim'))[0],
      'Convert to carousel',
    )
    expectEqual(
      'carousel, photo and text posts on /posts show Convert disabled with a short reason',
      [...new Set(await convertState("Facebook Dana's Bakery"))].sort().join(' | '),
      'Convert to carousel (disabled): Already a carousel | Convert to carousel (disabled): No video to convert | Convert to carousel (disabled): Photos are already slides',
    )
    // In its own tab, so this page stays on /posts for the next step.
    const convertHref = await page.getByRole('region', { name: 'TikTok @dana.kim' }).getByRole('link', { name: 'Convert to carousel' }).first().getAttribute('href')
    const pickerTab = await page.context().newPage()
    await pickerTab.goto(`${BASE}${convertHref}`)
    expectEqual(
      "a post card's Convert on /posts opens the picker with that video and its style picker",
      await pickerTab
        .getByRole('complementary', { name: 'Selected video' })
        .getByRole('combobox', { name: /^Style/ })
        .waitFor({ timeout: 10_000 })
        .then(() => new URL(pickerTab.url()).searchParams.has('post'), () => false),
      true,
    )
    await pickerTab.close()

    console.log('\nPublishing: uploading media')
    // The sidebar no longer links Publish (#62), so the page is opened by its URL.
    await page.goto(`${BASE}/publish`)
    await page.getByText('@dana.kim').waitFor()
    ok('/publish lists the connected accounts')
    await hydrated(page, 'input[type=file]')
    await shot(page, 'publish-empty')
    const png = await samplePng(page)
    await page.getByLabel('Video or photo').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: png })
    await page.getByAltText('Preview of your photo').waitFor()
    await page.getByRole('progressbar').waitFor({ state: 'detached', timeout: 30_000 })
    const [imageRow] = d1Rows(
      `select m.kind, m.status, m.content_type as type, m.file_name as name, m.width, m.height from media m join brand b on b.id = m.brand_id
       join user u on u.id = b.owner_user_id where u.email = '${user.email}' order by m.created_at desc limit 1`,
    )
    expectEqual(
      'a picked PNG is converted to JPEG in the browser before upload',
      JSON.stringify(imageRow),
      JSON.stringify({ kind: 'image', status: 'ready', type: 'image/jpeg', name: 'cover.jpg', width: 1080, height: 1350 }),
    )
    const video = await sampleVideo(page)
    await page.getByLabel('Video or photo').setInputFiles({ name: 'sample.mp4', mimeType: 'video/mp4', buffer: video })
    await page.getByLabel('Preview of your video').waitFor()
    await page.getByRole('progressbar').waitFor({ state: 'detached', timeout: 30_000 })
    const [videoRow] = d1Rows(
      `select m.id, m.brand_id as brandId, m.kind, m.status, m.content_type as type, m.size_bytes as size, m.width, m.height,
         m.duration_ms between 3500 and 4500 as duration, m.upload_id as uploadId
       from media m join brand b on b.id = m.brand_id join user u on u.id = b.owner_user_id where u.email = '${user.email}' order by m.created_at desc limit 1`,
    )
    expectEqual(
      'an uploaded video is saved ready in D1 with its size, dimensions and duration',
      JSON.stringify({ ...videoRow, id: undefined, brandId: undefined }),
      JSON.stringify({ kind: 'video', status: 'ready', type: 'video/mp4', size: video.length, width: 720, height: 1280, duration: 1, uploadId: null }),
    )
    expectEqual('the video bytes are in the local R2 bucket under the brand', r2Object(`brands/${videoRow.brandId}/media/${videoRow.id}`).equals(video), true)
    console.log('\nPublishing to TikTok (fake TikTok server)')
    expectEqual('a TikTok account connected without video.publish is listed but blocked', await page.getByRole('radio', { name: /@dana\.cooks/ }).isDisabled(), true)
    await page.getByRole('button', { name: 'Allow posting' }).first().waitFor()
    ok('an account whose grant lacks posting offers Allow posting on /publish')
    await shot(page, 'access-publish-allow')
    expectEqual(
      'an Instagram account that declined publishing on a reconnect is blocked too: the latest grant counts',
      await page.getByRole('radio', { name: /@dana\.makes/ }).isDisabled(),
      true,
    )
    await page.getByText('@dana.kim', { exact: true }).click()
    const tiktokForm = page.getByRole('region', { name: 'TikTok settings' })
    await tiktokForm.getByText('Posting to TikTok as Dana Kim').waitFor()
    ok('choosing a TikTok account queries creator_info and shows the creator nickname')
    const privacy = tiktokForm.getByRole('combobox', { name: /^Who can view this video/ })
    const postButton = page.getByRole('button', { name: 'Post to TikTok' })
    expectEqual(
      'privacy has no default, and lists exactly the levels creator_info returned',
      JSON.stringify([await privacy.textContent(), await (async () => {
        await privacy.click()
        const names = await tiktokForm.getByRole('option').allTextContents()
        await page.keyboard.press('Escape')
        return names
      })()]),
      JSON.stringify(['Choose who can view', ['Everyone', 'Friends', 'Only me']]),
    )
    expectEqual('Post stays disabled until a privacy level is chosen', await postButton.isDisabled(), true)
    const interactions = ['Comment', 'Duet', 'Stitch'].map((name) => tiktokForm.getByRole('checkbox', { name: new RegExp(`^${name}`) }))
    expectEqual(
      'Comment, Duet and Stitch start off, and Stitch is disabled because creator_info says so',
      JSON.stringify(await Promise.all(interactions.map(async (c) => [await c.isChecked(), await c.isDisabled()]))),
      JSON.stringify([[false, false], [false, false], [false, true]]),
    )
    const disclose = tiktokForm.getByRole('switch', { name: 'Disclose video content' })
    expectEqual('the content disclosure switch starts off', await disclose.isChecked(), false)
    await pickOption(tiktokForm, 'Who can view this video', 'Only me')
    await disclose.check()
    await tiktokForm.getByText('You need to indicate if your content promotes yourself, a third party, or both.').waitFor()
    // The form reports its settings after it renders, so give the button a moment to follow.
    const disabledSoon = (button: typeof postButton) => until('the button to disable', async () => (await button.isDisabled()) || null, 5000).catch(() => false)
    expectEqual('with disclosure on and nothing chosen, Post is disabled', await disabledSoon(postButton), true)
    const brandedContent = tiktokForm.getByRole('checkbox', { name: /^Branded content/ })
    expectEqual('Branded content is disabled while only the creator can view', await brandedContent.isDisabled(), true)
    await pickOption(tiktokForm, 'Who can view this video', 'Everyone')
    await brandedContent.check()
    await tiktokForm.getByText("Your video will be labeled as 'Paid partnership'").waitFor()
    await tiktokForm.getByRole('link', { name: 'Branded Content Policy' }).waitFor()
    await shot(page, 'tiktok-branded-content')
    await privacy.click()
    expectEqual("with Branded content on, 'Only me' can't be chosen", await tiktokForm.getByRole('option', { name: /^Only me/ }).getAttribute('aria-disabled'), 'true')
    await page.keyboard.press('Escape')
    await brandedContent.uncheck()
    await tiktokForm.getByRole('checkbox', { name: 'Your brand' }).check()
    await tiktokForm.getByText("Your video will be labeled as 'Promotional content'").waitFor()
    expectEqual(
      'Your brand alone shows the Promotional content label and only the Music Usage Confirmation',
      JSON.stringify(await tiktokForm.getByRole('link').allTextContents()),
      JSON.stringify(['Music Usage Confirmation']),
    )
    await interactions[0].check()
    await page.getByLabel('Title').fill('Verify post #glendy')
    await shot(page, 'tiktok-settings')
    await postButton.click()
    await page.getByText('TikTok can take a few minutes to process your video before it shows on your profile.').waitFor()
    ok('posting shows that TikTok may take a few minutes')
    await page.getByRole('region', { name: 'This post' }).getByRole('link', { name: 'View the post' }).waitFor({ timeout: 60_000 })
    await shot(page, 'tiktok-posted')
    const [tiktokJob] = d1Rows(
      `select j.status, j.remote_id as remoteId, j.permalink, j.error_code as error from publish_job j join brand b on b.id = j.brand_id
       join user u on u.id = b.owner_user_id where u.email = '${user.email}' and j.platform = 'tiktok' order by j.created_at desc limit 1`,
    )
    const sent = FAKE_TIKTOK_POSTS.at(-1)!
    expectEqual(
      'the job ends published with the post link, after polling the publish status',
      JSON.stringify(tiktokJob),
      JSON.stringify({ status: 'published', remoteId: sent.publishId, permalink: `https://www.tiktok.com/@dana.kim/video/${fakeTiktokPostId(sent.publishId)}`, error: null }),
    )
    expectEqual(
      'TikTok received the chosen settings and the whole video by FILE_UPLOAD',
      JSON.stringify({ ...sent.postInfo, bytes: Buffer.concat(sent.received).equals(video), type: sent.contentType, checks: sent.statusChecks }),
      JSON.stringify({
        title: 'Verify post #glendy',
        privacy_level: 'PUBLIC_TO_EVERYONE',
        disable_comment: false,
        disable_duet: true,
        disable_stitch: true,
        brand_content_toggle: false,
        brand_organic_toggle: true,
        bytes: true,
        type: 'video/mp4',
        checks: 2,
      }),
    )
    console.log('\nPublishing to Instagram and a Facebook Page (fake Meta server)')
    const thisPost = page.getByRole('region', { name: 'This post' })
    async function postAndWait(button: string) {
      await page.getByRole('button', { name: button }).click()
      await thisPost.getByRole('link', { name: 'View the post' }).waitFor({ timeout: 60_000 })
    }
    async function pick(file: { name: string; mimeType: string; buffer: Buffer }, preview: () => Promise<void>) {
      await page.getByLabel('Video or photo').setInputFiles(file)
      await preview()
      await page.getByRole('progressbar').waitFor({ state: 'detached', timeout: 30_000 })
    }
    const lastJob = (platform: string) =>
      d1Rows(
        `select j.status, j.permalink, j.platform_post_id as postId from publish_job j join brand b on b.id = j.brand_id
         join user u on u.id = b.owner_user_id where u.email = '${user.email}' and j.platform = '${platform}' order by j.created_at desc limit 1`,
      )[0]
    const received = () => {
      const p = FAKE_META_POSTS.at(-1)!
      return { kind: p.kind, account: p.accountId, caption: p.caption, type: p.contentType }
    }

    await page.getByText('@dana.studio', { exact: true }).click()
    await page.getByRole('region', { name: 'Instagram settings' }).getByText('This video posts as a Reel and shows in your feed.').waitFor()
    await page.getByLabel('Caption').fill('Reel from Glendy')
    await postAndWait('Post to Instagram')
    await shot(page, 'instagram-reel-posted')
    expectEqual(
      'Instagram fetched the video from its signed Glendy URL and published it as a Reel',
      JSON.stringify({ ...received(), same: FAKE_META_POSTS.at(-1)!.bytes.equals(video) }),
      JSON.stringify({ kind: 'instagram_reel', account: '17841400123456789', caption: 'Reel from Glendy', type: 'video/mp4', same: true }),
    )
    expectEqual(
      'the Reel job ends published with its Instagram permalink, after the container finished processing',
      JSON.stringify(lastJob('instagram')),
      JSON.stringify({ status: 'published', permalink: FAKE_META_POSTS.at(-1)!.permalink, postId: FAKE_META_POSTS.at(-1)!.id }),
    )

    await pick({ name: 'cover.png', mimeType: 'image/png', buffer: png }, () => page.getByAltText('Preview of your photo').waitFor())
    const accounts = page.getByRole('region', { name: 'Account' })
    await accounts.getByText('@dana.kim', { exact: true }).click()
    await page.getByText("TikTok can't post a photo. Pick a video instead.").waitFor()
    expectEqual('a photo with a TikTok account says TikTok posts videos only, and Post stays disabled', await page.getByRole('button', { name: 'Post to TikTok' }).isDisabled(), true)
    await accounts.getByText('@dana.studio', { exact: true }).click()
    await page.getByRole('region', { name: 'Instagram settings' }).getByText('This photo posts to your feed.').waitFor()
    await page.getByLabel('Caption').fill('Photo from Glendy')
    await postAndWait('Post to Instagram')
    expectEqual(
      'an Instagram photo is posted to the feed as the JPEG the browser made',
      JSON.stringify({ ...received(), jpeg: FAKE_META_POSTS.at(-1)!.bytes.subarray(0, 2).toString('hex') }),
      JSON.stringify({ kind: 'instagram_image', account: '17841400123456789', caption: 'Photo from Glendy', type: 'image/jpeg', jpeg: 'ffd8' }),
    )

    const bakery = FAKE_PAGES.bakery.id
    await page.getByText("Dana's Bakery", { exact: true }).click()
    await page.getByRole('region', { name: 'Facebook settings' }).getByText('This photo posts to the Page.').waitFor()
    await page.getByLabel('Caption').fill('Fresh from the oven')
    await shot(page, 'facebook-photo')
    await postAndWait('Post to Facebook')
    expectEqual(
      'a photo posts to the Facebook Page, and the job links to the Page post',
      JSON.stringify({ ...received(), job: lastJob('facebook') }),
      JSON.stringify({
        kind: 'page_photo',
        account: bakery,
        caption: 'Fresh from the oven',
        type: 'image/jpeg',
        job: { status: 'published', permalink: `https://www.facebook.com/${FAKE_META_POSTS.at(-1)!.id}`, postId: FAKE_META_POSTS.at(-1)!.id },
      }),
    )

    await pick({ name: 'sample.mp4', mimeType: 'video/mp4', buffer: video }, () => page.getByLabel('Preview of your video').waitFor())
    await page.getByRole('region', { name: 'Facebook settings' }).getByText('This video posts to the Page.').waitFor()
    await postAndWait('Post to Facebook')
    const pageVideo = FAKE_META_POSTS.at(-1)!
    expectEqual(
      'a video posts to the Page and the job waits for Facebook to process it',
      JSON.stringify({ ...received(), same: pageVideo.bytes.equals(video), job: lastJob('facebook') }),
      JSON.stringify({
        kind: 'page_video',
        account: bakery,
        caption: 'Fresh from the oven',
        type: 'video/mp4',
        same: true,
        job: { status: 'published', permalink: `https://www.facebook.com/${bakery}/videos/${pageVideo.id}/`, postId: pageVideo.id },
      }),
    )
    await shot(page, 'facebook-video-posted')
    const recentLinks = page.getByRole('region', { name: 'Recent posts' }).getByRole('link', { name: 'View the post' })
    expectEqual(
      'Recent posts keeps each job live until all five show as posted, each with its link',
      await until('five posted jobs', async () => ((await recentLinks.count()) === 5 ? 5 : null), 15_000).catch(() => recentLinks.count()),
      5,
    )
    const unsigned = await statusAndLocation(`/api/media/${videoRow.id}/file?expires=${Math.floor(Date.now() / 1000) + 600}&sig=AAAA`)
    expectEqual('a media URL without a valid signature is a 404', unsigned.status, 404)
    const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ')
    const part = (headers: Record<string, string>) =>
      statusAndLocation(`/api/media/${videoRow.id}/parts/1`, { method: 'PUT', body: 'x', headers }).then((r) => r.status)
    expectEqual(
      'an upload part from another site, or without a session, is refused',
      `${await part({ cookie, 'sec-fetch-site': 'cross-site' })} ${await part({})}`,
      '403 401',
    )

    console.log('\nVideo to carousel (fake Apify server)')
    await page.getByRole('navigation', { name: 'App' }).getByRole('link', { name: 'Carousels' }).click()
    await page.waitForURL(`${BASE}/carousels`)
    await page.getByRole('heading', { name: 'Your best videos, now swipeable' }).waitFor()
    ok('Carousels in the sidebar opens /carousels, which starts empty with the mascot')
    await shots(page, 'carousels-empty')
    await page.getByRole('link', { name: 'Convert a video' }).click()
    await page.waitForURL(`${BASE}/carousels/new`)
    await hydrated(page, 'main [role=group] button')
    const accountChips = page.getByRole('group', { name: 'Account' })
    const grid = page.getByRole('region', { name: 'Your posts' }).getByRole('listitem')
    const convert = page.getByRole('button', { name: 'Convert to carousel' })
    // A chip's pressed state renders with its account's posts; the URL changes before they load.
    async function filterBy(name: string) {
      await accountChips.getByRole('button', { name }).click()
      await accountChips.getByRole('button', { name, pressed: true }).waitFor()
    }
    expectEqual(
      'the picker filters by every connected account, and Convert waits for a pick',
      // Accounts shared in one Meta login are created in the same second, so their order isn't fixed.
      `${(await accountChips.getByRole('button').allTextContents()).sort().join(', ')} | ${await convert.isDisabled()}`,
      "@dana.cooks · TikTok, @dana.kim · TikTok, @dana.makes · Instagram, @dana.studio · Instagram, All accounts, Dana's Bakery · Facebook | true",
    )

    await filterBy('@dana.studio · Instagram')
    await grid.getByRole('button', { name: /^Carousel/ }).first().click()
    await page.locator('#convert-reason').waitFor()
    expectEqual(
      'selecting a carousel keeps it selectable but disables Convert, with the reason linked by aria-describedby',
      await convert.evaluate((b: HTMLButtonElement) => `${b.disabled} ${document.getElementById(b.getAttribute('aria-describedby')!)?.textContent}`),
      "true This post is already a carousel, so there's nothing to convert. Pick a video instead.",
    )
    await shots(page, 'picker-blocked')

    await filterBy('@dana.kim · TikTok')
    expectEqual('the picker shows 24 posts at a time', await grid.count(), 24)
    await page.getByRole('button', { name: 'Show older videos' }).click()
    expectEqual(
      'Show older videos adds the next page of @dana.kim posts',
      await until('older posts', async () => ((await grid.count()) > 24 ? true : null), 10_000),
      true,
    )
    const picked = LIVE_PLATFORM === 'instagram' ? { chip: '@dana.studio · Instagram', kind: /^Reel/, handle: '@dana.studio' } : { chip: '', kind: /^Video/, handle: '@dana.kim' }
    if (picked.chip) await filterBy(picked.chip)
    await grid.getByRole('button', { name: picked.kind }).first().click()
    await page.waitForURL((url) => url.searchParams.has('post'))
    await page.getByRole('complementary', { name: 'Selected video' }).getByText(picked.handle).first().waitFor()
    const stylePick = page.getByRole('complementary', { name: 'Selected video' }).getByRole('combobox', { name: /^Style/ })
    const pickedLabel = async () => (await stylePick.innerText()).trim()
    const styleList = page.getByRole('listbox', { name: 'Styles' })
    await stylePick.waitFor()
    expectEqual('with no styles yet, the Styles picker asks for some and Convert waits', `${await pickedLabel()} | ${await convert.isDisabled()}`, 'Pick styles | true')
    await stylePick.focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('End')
    expectEqual(
      'the Styles picker opens from the keyboard, and End reaches New style…',
      (await page.locator(`[id="${await stylePick.getAttribute('aria-activedescendant')}"]`).textContent())?.endsWith('New style…'),
      true,
    )
    await page.keyboard.press('Escape')
    await styleList.waitFor({ state: 'detached' })
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    expectEqual('Enter picks None and enables Convert, with the list still open for more picks', `${await pickedLabel()} | ${await convert.isEnabled()} | ${await styleList.isVisible()}`, 'None | true | true')
    await page.keyboard.press('Escape')
    await page.reload()
    await hydrated(page, 'main [role=group] button')
    await page.getByRole('complementary', { name: 'Selected video' }).getByText(picked.handle).first().waitFor()
    ok('the pick lives in ?post=, so a reload keeps it')
    await shots(page, 'picker-video')

    // A verify run stopped midway leaves its boards on this hub post and the post processed, which would skip the download.
    const pickedPost = new URL(page.url()).searchParams.get('post')!
    d1Rows(`delete from board where id in (select board_id from board_source where post_id = '${pickedPost}')`)
    d1Rows(`delete from post_asset where post_id = '${pickedPost}'`)
    d1Rows(`update post set process_status = null, process_attempt = 0 where id = '${pickedPost}'`)
    if (LIVE_APIFY_URL) d1Rows(`update post set permalink = '${LIVE_APIFY_URL}', duration_ms = null where id = '${pickedPost}'`)
    // None stands alone, so picking it clears the style picked for the creator; the new style then joins nothing.
    await stylePick.click()
    await styleList.getByRole('option', { name: /^None/ }).click()
    expectEqual('None clears the other picks', await pickedLabel(), 'None')
    await styleList.getByRole('option', { name: 'New style…' }).click()
    const newStyle = page.getByRole('dialog', { name: 'New style' })
    expectEqual(
      'New style opens the full style editor in a dialog, with nothing to use until something is added',
      await newStyle.getByRole('button', { name: 'Add something to use this style' }).isDisabled(),
      true,
    )
    await newStyle.getByLabel('Style name').fill('Verify voice')
    await newStyle.getByRole('textbox', { name: 'Instructions' }).fill(STYLE_MARKER)
    await newStyle.getByLabel('Choose files').setInputFiles({ name: 'reference.png', mimeType: 'image/png', buffer: png })
    await newStyle.getByRole('button', { name: 'Use this style' }).click()
    await newStyle.waitFor({ state: 'detached' })
    expectEqual('Use this style closes the dialog with the new style picked', await until('the new style to be picked', async () => ((await pickedLabel()) === 'Verify voice' ? true : null), 5_000), true)
    expectEqual('the dialog saved the style before handing it back', d1Rows(`select title from carousel_style where instructions = '${STYLE_MARKER}'`)[0]?.title, 'Verify voice')
    await shots(page, 'convert-style-picked')

    // The eye on a style's row opens a quick look without leaving the page, then every detail, its written guide included.
    const stylePreview = page.getByRole('dialog', { name: 'Verify voice' })
    await stylePick.click()
    await styleList.getByRole('button', { name: 'Preview Verify voice' }).click()
    const toDetails = stylePreview.getByRole('button', { name: 'View all details' })
    await toDetails.waitFor()
    expectEqual(
      'the eye opens a quick look at the style: its guide, a stack of its slides, and Remove from picks since it is picked',
      `${await styleList.isVisible()} | ${await stylePreview.getByText(STYLE_MARKER).isVisible()} | ${await stylePreview.getByRole('button', { name: /Style slides · 1\. Showing slide 1 of 1/ }).count()} | ${await stylePreview.getByRole('button', { name: 'Remove from picks' }).isVisible()}`,
      'false | true | 1 | true',
    )
    await shots(page, 'style-quick-look')
    await toDetails.click()
    const guide = stylePreview.getByRole('region', { name: 'Style guide' })
    await guide.waitFor()
    expectEqual(
      'View all details shows the written style guide in full and the style slides, with a way back',
      `${(await guide.innerText()).includes(STYLE_MARKER)} | ${await stylePreview.getByRole('list', { name: 'Style slides' }).getByRole('button').count()} | ${await stylePreview.getByRole('link', { name: 'Edit style' }).isVisible()}`,
      'true | 1 | true',
    )
    await shots(page, 'style-details')
    await stylePreview.getByRole('button', { name: 'Remove from picks' }).click()
    expectEqual('Remove from picks in the preview unpicks the style in the picker', await pickedLabel(), 'Pick styles')
    await stylePreview.getByRole('button', { name: 'Add to picks' }).click()
    expectEqual('Add to picks picks it again', await pickedLabel(), 'Verify voice')
    await stylePreview.getByRole('button', { name: 'Back to quick look' }).click()
    await toDetails.waitFor()
    ok('Back returns to the quick look')
    await stylePreview.getByRole('button', { name: 'Close' }).click()
    await stylePreview.waitFor({ state: 'detached' })
    // Park the mouse, or the list opens under it and hovering moves the active row.
    await page.mouse.move(0, 0)
    await stylePick.focus()
    await page.keyboard.press('ArrowDown')
    await styleList.waitFor()
    expectEqual(
      'the list opens on the picked style',
      (await page.locator(`[id="${await stylePick.getAttribute('aria-activedescendant')}"]`).textContent())?.slice(0, 12),
      'Verify voice',
    )
    await page.keyboard.press('ArrowRight')
    const keyedPreview = page.getByRole('dialog', { name: 'Verify voice' })
    await keyedPreview.waitFor()
    ok('ArrowRight on a style in the open list previews it')
    const desktop = page.viewportSize()!
    await page.setViewportSize({ width: 390, height: 844 })
    const sheetBox = (await keyedPreview.boundingBox())!
    expectEqual('on a phone the preview is a bottom sheet', `${Math.round(sheetBox.width)} ${Math.round(sheetBox.y + sheetBox.height)}`, '390 844')
    await page.setViewportSize(desktop)
    await page.keyboard.press('Escape')
    await keyedPreview.waitFor({ state: 'detached' })
    await convert.click()
    await page.waitForURL((url) => /^\/carousels\/(?!new$)[^/]+$/.test(url.pathname))
    const boardId = new URL(page.url()).pathname.split('/').at(-1)!
    const boardUrl = `${BASE}/carousels/${boardId}`
    const editorUrl = new RegExp(`^${BASE}/carousels/${boardId}/[^/?]+$`)
    const glendyPanel = page.getByRole('complementary', { name: 'Glendy' })
    const carouselsArea = page.getByRole('region', { name: 'Carousels' })
    const cards = carouselsArea.getByRole('link')
    const PREP = ['Grabbing the video and its cover', 'Listening for what you said', 'Watching it second by second']
    const prepStep = await until(
      'the prep step under the cover',
      async () => {
        const step = ((await carouselsArea.getByRole('status').textContent().catch(() => '')) ?? '').trim().replace(/\.$/, '')
        return PREP.includes(step) ? step : null
      },
      10_000,
    )
    expectEqual(
      "Convert lands on the board: Glendy's panel holds the request, the board shows the video's cover with its prep step, and no carousel until Glendy drafts one",
      `${PREP.includes(prepStep)} ${(await glendyPanel.getByText(/Verify voice/).count()) > 0} ${await cards.count()}`,
      'true true 0',
    )
    const processStep = glendyPanel.locator('[data-step]').first()
    expectEqual(
      "the turn's first step is the server's: the panel shows the video being processed, with its prep stage under it",
      await until(
        'the processing step in the panel',
        async () => {
          const [label, detail] = ((await processStep.innerText().catch(() => '')) ?? '').split('\n')
          return label === `Processing ${picked.handle}'s video…` && PREP.includes(detail) ? `${await processStep.getAttribute('data-step')} ${label}` : null
        },
        10_000,
      ),
      `active Processing ${picked.handle}'s video…`,
    )
    await shots(page, 'board-prep')
    // Transcription and storyboards call the real Media, Images and Workers AI services (no local simulation).
    // A real video goes from local R2 to the remote Media binding once per sheet, so allow minutes. Then the CAROUSEL
    // Workflow writes the draft through the fake AI server and cuts its photos in the local ffmpeg container.
    await cards.first().waitFor({ timeout: LIVE_APIFY_URL ? 900_000 : 180_000 })
    expectEqual(
      'once the video is processed, the step is done and the carousel Glendy drafts appears on the board as a card',
      `${await processStep.getAttribute('data-step')} ${await processStep.innerText().then((t) => t.split('\n')[0])} ${await cards.count()}`,
      `done Processed ${picked.handle}'s video 1`,
    )
    // A draft's step is under way until its carousel is written, then done.
    const drafting = (line: string) => line.replace(/^(active Drafting|done Drafted) (.+?)…?$/, 'draft step: $2')
    expectEqual(
      "after the processing step, Glendy's answer: a step for the carousel it started in the style asked for, then one short line",
      await until(
        "Glendy's answer",
        async () => {
          const lines = (await chatLines(glendyPanel)).slice(1).map(drafting)
          return lines.at(-1)?.startsWith('text') ? lines.join(' | ') : null
        },
        30_000,
      ),
      'draft step: a carousel in Verify voice | text On it. Each carousel shows on the board as it starts.',
    )
    await shots(page, 'board-drafting')
    await cards.first().dblclick()
    await page.waitForURL(editorUrl)
    await page.locator('[data-canvas]').waitFor({ timeout: 180_000 })
    ok("the card opens the carousel's editor, which follows the draft live and opens on it")
    console.log('\nCarousel editor (on the draft, fake AI server)')
    expectEqual(
      "the picked style only words the request, and Glendy fetched it with get_style: its guidance and its reference image",
      await lastDraftStyle(),
      'guidance + 1 image',
    )
    const { carouselId } = await verifyEditor({ page, base: BASE, boardId })
    console.log('\nExport and Remove captions (a local Chrome as Browser Run, fake AI server)')
    await verifyExportAndCaptions({ page, base: BASE, boardId, carouselId })
    const [converted] = d1Rows(
      `select s.id as sourceId, s.post_id as postId, p.process_status as postStatus, p.process_attempt as attempt, p.scrape_run_id as runId,
       p.scrape_cost_usd as cost, a.id as assetId, a.r2_key as key, a.size_bytes as size, a.duration_ms as durationMs
       from board_source s join post p on p.id = s.post_id join post_asset a on a.post_id = s.post_id and a.role = 'video' where s.board_id = '${boardId}'`,
    )
    const videoBytes = LIVE_APIFY_URL ? Number(converted?.size) : statSync('scripts/fixtures/talking.mp4').size
    const durationMs = Number(converted?.durationMs)
    if (LIVE_APIFY_URL) {
      expectEqual('real Apify scraped the post: a video asset with bytes and a length', videoBytes > 0 && durationMs > 0, true)
      ok(`Apify run ${String(converted?.runId)} cost usageTotalUsd ${String(converted?.cost)}`)
    }
    expectEqual(
      "D1 holds the board with the picked post as its source, the post processed once, and a video asset under the post the size of the downloaded file",
      `${converted?.postId === pickedPost} ${converted?.postStatus} ${converted?.attempt} ${String(converted?.key).startsWith('posts/')} ${converted?.size}`,
      `true ready 1 true ${videoBytes}`,
    )
    expectEqual('the video is in the local R2 bucket', r2Object(String(converted.key)).length, videoBytes)
    const assetPath = `/api/boards/${boardId}/sources/${String(converted.sourceId)}/assets/${String(converted.assetId)}`
    await page.getByRole('button', { name: 'Original post' }).click()
    const original = page.locator('#source-video video')
    expectEqual(
      'Original post plays the video from the asset route',
      await page
        .waitForFunction(() => document.querySelector<HTMLVideoElement>('#source-video video')!.readyState >= 1, null, { timeout: 15_000 })
        .then(() => original.evaluate((v: HTMLVideoElement, ms) => `${new URL(v.src).pathname} ${Math.abs(v.duration - ms / 1000) < 1.5}`, durationMs)),
      `${assetPath} true`,
    )
    await page.getByRole('button', { name: 'Close original post' }).click()
    const ranged = await page.request.get(BASE + assetPath, { headers: { range: 'bytes=0-99' } })
    expectEqual(
      'the asset route answers a Range request with 206 and just those bytes',
      `${ranged.status()} ${ranged.headers()['content-range']} ${ranged.headers()['accept-ranges']} ${(await ranged.body()).length} ${ranged.headers()['cache-control']}`,
      `206 bytes 0-99/${videoBytes} bytes 100 private, max-age=3600`,
    )
    const [transcript] = d1Rows(`select language, has_speech as speech, text, srt from video_transcript where asset_id = '${String(converted.assetId)}'`)
    expectEqual(
      'the transcript row holds the whole video as one SRT file, cues numbered from 1',
      /^1\n00:00:00,\d{3} --> \d{2}:\d{2}:\d{2},\d{3}\n/.test(String(transcript?.srt)) || transcript?.speech === 0,
      true,
    )
    if (LIVE_APIFY_URL) expectEqual('Whisper saved a transcript of the real video', transcript !== undefined, true)
    else {
      expectEqual(
        'Whisper transcribed the fixture: English speech with its words',
        `${transcript?.language} ${transcript?.speech} ${/week in the bay/i.test(String(transcript?.text))} ${/founders/i.test(String(transcript?.text))}`,
        'en 1 true true',
      )
    }
    // One frame per second from 0 s, 16 to a sheet (src/server/carousel/media.ts).
    const frameTotal = Math.ceil(durationMs / 1000)
    const expectedSheets = Array.from({ length: Math.ceil(frameTotal / 16) }, (_, sheet) => ({
      sheet,
      startMs: sheet * 16_000,
      frames: Math.min(16, frameTotal - sheet * 16),
      columns: 4,
      rows: 4,
    }))
    const sheets = d1Rows(`select sheet, start_ms as startMs, frame_count as frames, columns, rows, r2_key as key from storyboard_sheet where asset_id = '${String(converted.assetId)}' order by sheet`)
    expectEqual(
      `a ${frameTotal} s video gets ${expectedSheets.length} 4x4 sheets of ${expectedSheets.map((s) => s.frames).join(', ')} frames`,
      JSON.stringify(sheets.map(({ key: _, ...sheet }) => sheet)),
      JSON.stringify(expectedSheets),
    )
    expectEqual('each sheet is a JPEG in the local R2 bucket', sheets.map((s) => r2Object(String(s.key)).subarray(0, 2).toString('hex')).join(' '), expectedSheets.map(() => 'ffd8').join(' '))
    const tile = sheets.length ? d1Rows(`select tile_width as w, tile_height as h from storyboard_sheet where asset_id = '${String(converted.assetId)}' limit 1`)[0] : { w: 0, h: 0 }
    const sheetPath = (sheet: number) => `/api/boards/${boardId}/sources/${String(converted.sourceId)}/storyboards/${sheet}`
    expectEqual(
      'the storyboard route serves every sheet at 4 × 4 tiles',
      await page.evaluate(
        (paths) =>
          Promise.all(
            paths.map(
              (src) =>
                new Promise<string>((done) => {
                  const img = Object.assign(new Image(), { src })
                  img.onload = () => done(`${img.naturalWidth}x${img.naturalHeight}`)
                  img.onerror = () => done('error')
                }),
            ),
          ).then((sizes) => sizes.join(', ')),
        expectedSheets.map((s) => sheetPath(s.sheet)),
      ),
      expectedSheets.map(() => `${Number(tile.w) * 4}x${Number(tile.h) * 4}`).join(', '),
    )
    const lastFrames = expectedSheets.at(-1)!.frames
    if (lastFrames < 16) {
      expectEqual(
        'the last sheet has its frames first and black empty cells after them',
        await page.evaluate(
          ({ src, n }) =>
            new Promise<string>((done) => {
              const img = Object.assign(new Image(), { src })
              img.onload = () => {
                const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight }).getContext('2d')!
                c.drawImage(img, 0, 0)
                const cell = (i: number) => {
                  const [r, g, b] = c.getImageData((((i % 4) + 0.5) * img.naturalWidth) / 4, ((Math.floor(i / 4) + 0.5) * img.naturalHeight) / 4, 1, 1).data
                  return r + g + b < 40 ? 'black' : 'frame'
                }
                done([cell(0), cell(n), cell(15)].join(' '))
              }
            }),
          { src: sheetPath(expectedSheets.at(-1)!.sheet), n: lastFrames },
        ),
        'frame black black',
      )
    }


    // A post whose processing fails fails the turn that waited on it with the post's error, before Glendy starts any
    // carousel. Put the board back in that state: its post failed, and its newest turn failed on it.
    d1Rows(`update post set process_status = 'failed', process_error_code = 'post_unavailable' where id = '${pickedPost}'`)
    const failedTurn = crypto.randomUUID()
    d1Rows(
      `insert into chat_message (id, board_id, seq, role, content, turn_id) select '${failedTurn}-ask', '${boardId}', max(seq) + 1, 'user', '[{"role":"user","content":[{"type":"text","content":"Turn this video into an Instagram carousel."}]}]', '${failedTurn}' from chat_message where board_id = '${boardId}'`,
    )
    d1Rows(
      `insert into glendy_turn (id, board_id, trigger_message_id, status, error_code) values ('${failedTurn}', '${boardId}', '${failedTurn}-ask', 'failed', 'post_unavailable')`,
    )
    const failedCopy = 'The post looks private or deleted, so the download failed. Make it public, then try again.'
    await page.goto(`${BASE}/carousels`)
    const rows = page.getByRole('main').getByRole('listitem')
    expectEqual(
      "the list shows the board with its source's status and error",
      /Couldn't convert.*The post looks private or deleted/.test((await rows.allTextContents()).join(' | ')),
      true,
    )
    await shots(page, 'failed-list')
    await page.getByRole('link', { name: /Couldn't convert/ }).click()
    await page.waitForURL(boardUrl)
    await page.getByRole('alert').getByText(failedCopy).waitFor()
    expectEqual(
      "the list opens the board, which shows the video's failure with Try again and Pick another video in place of its carousels",
      `${await carouselsArea.getByRole('button', { name: 'Try again' }).count()} ${await carouselsArea.getByRole('link', { name: 'Pick another video' }).count()} ${await carouselsArea.locator('ul').count()}`,
      '1 1 0',
    )
    await shots(page, 'board-convert-failed')
    await hydrated(page, 'section[aria-label=Carousels] button')
    await carouselsArea.getByRole('button', { name: 'Try again' }).click()
    await carouselsArea.getByRole('status').waitFor()
    ok('Try again runs the failed turn again, and the board goes back to processing the video')
    const retriedId = await until('the retried turn to start a carousel', () => (d1Rows(`select carousel_id as id from glendy_task where turn_id = '${failedTurn}'`)[0]?.id as string | undefined) ?? null, LIVE_APIFY_URL ? 900_000 : 180_000)
    await carouselsArea.locator(`a[href$="/${retriedId}"]`).waitFor({ timeout: 60_000 })
    await until('the retried draft', () => (d1Rows(`select status from glendy_turn where id = '${failedTurn}'`)[0]?.status === 'done' ? true : null), 180_000)
    ok('the carousel Glendy starts shows on the board, and the turn ends once its draft is written')
    expectEqual(
      "Try again processes the post again under a new attempt, reusing its video, and Glendy drafts a carousel",
      JSON.stringify([
        ...d1Rows(`select process_status as status, process_attempt as attempt, process_error_code as error from post where id = '${pickedPost}'`),
        ...d1Rows(`select count(*) as n from post_asset where post_id = '${pickedPost}' and role = 'video'`),
        ...d1Rows(`select count(*) as n from carousel where board_id = '${boardId}'`),
        ...d1Rows(`select status, attempt from carousel where id = '${retriedId}'`),
        ...d1Rows(`select status, attempt, error_code as error from glendy_turn where id = '${failedTurn}'`),
      ]),
      JSON.stringify([{ status: 'ready', attempt: 2, error: null }, { n: 1 }, { n: 3 }, { status: 'draft', attempt: 1 }, { status: 'done', attempt: 2, error: null }]),
    )
    expectEqual(
      "Try again is the same turn's next attempt: its request stays, and its processing step is written again after it",
      JSON.stringify(
        d1Rows(`select role, content like '%"server":true%' as server from chat_message where turn_id = '${failedTurn}' order by seq limit 3`).map((m) => `${m.role}${Number(m.server) ? ' server' : ''}`),
      ),
      JSON.stringify(['user', 'assistant server', 'user server']),
    )
    await page.goto(`${BASE}/carousels`)
    await rows.first().getByText('Ready', { exact: true }).waitFor()
    ok('the list shows the board ready')
    await rows.first().locator('[data-layer-box]').first().waitFor({ timeout: 15_000 })
    expectEqual(
      'its cover is the first slide of its newest carousel, drawn from its layers with no photo, and its detail line counts the carousels',
      `${await rows.first().locator('[data-layer-box]').count()} ${await rows.first().locator('img[data-slide-photo]').count()} ${/3 carousels/.test((await rows.first().textContent()) ?? '')}`,
      '3 0 true',
    )
    await shots(page, 'carousels-list')

    await page.goto(`${BASE}/carousels/new`)
    await hydrated(page, 'main [role=group] button')
    await filterBy(picked.chip || '@dana.kim · TikTok')
    await grid.getByRole('button', { name: /Converted/ }).first().click()
    const made = page.getByRole('region', { name: 'From this video' })
    await made.getByRole('link').first().waitFor()
    await page.getByRole('button', { name: 'Convert to carousel' }).waitFor()
    ok('a converted post is marked in the picker, lists its carousels, and can still make another')
    await made.getByRole('link').first().click()
    await page.waitForURL(editorUrl)
    ok('a carousel in that list opens in the editor')

    // Convert again on the converted post, in three styles: a second board, where Glendy starts a carousel per style and
    // all three draft at once, finding the post processed and not processing it again.
    const processedBefore = JSON.stringify([
      ...d1Rows(`select process_status as status, process_attempt as attempt from post where id = '${pickedPost}'`),
      ...d1Rows(`select id from post_asset where post_id = '${pickedPost}' order by id`),
    ])
    await page.goBack()
    await stylePick.waitFor()
    await until('the styles', async () => ((await pickedLabel()) !== 'Pick styles' ? true : null), 5_000)
    await stylePick.click()
    await styleList.getByRole('option', { name: /^None/ }).click()
    await styleList.getByRole('option', { name: /^Verify voice/ }).click()
    for (const title of ['Verify bold', 'Verify soft']) {
      if (!(await styleList.isVisible())) await stylePick.click()
      await styleList.getByRole('option', { name: 'New style…' }).click()
      await newStyle.getByLabel('Style name').fill(title)
      await newStyle.getByRole('textbox', { name: 'Instructions' }).fill(`${title}: one short line per slide.`)
      await newStyle.getByRole('button', { name: 'Use this style' }).click()
      await newStyle.waitFor({ state: 'detached' })
    }
    const convertMany = page.getByRole('button', { name: 'Convert to 3 carousels' })
    // The picks read in the list's order, which is the order the request names them in.
    const three = await until('three picks', async () => ((await pickedLabel()).split(', ').length === 3 ? (await pickedLabel()).split(', ') : null), 5_000)
    expectEqual(
      'a style picked in the list and each new style join the picks, and Convert says how many carousels it starts',
      `${[...three].sort().join(', ')} | ${await convertMany.isEnabled()} | ${await page.getByText('Glendy drafts 3 carousels at once, one in each style.').isVisible()}`,
      'Verify bold, Verify soft, Verify voice | true | true',
    )
    await shots(page, 'convert-three-styles')
    await convertMany.click()
    await page.waitForURL((url) => /^\/carousels\/(?!new$)[^/]+$/.test(url.pathname) && url.pathname !== `/carousels/${boardId}`)
    const secondBoard = new URL(page.url()).pathname.split('/').at(-1)!
    await until('three cards on the board', async () => ((await cards.count()) === 3 ? true : null), 60_000)
    expectEqual(
      'Glendy starts a carousel per style, and all three show on the board drafting at once',
      `${(await cards.allInnerTexts()).map((t) => t.split('\n').at(-1)).join(', ')} | ${d1Rows(`select count(*) as n from glendy_task where board_id = '${secondBoard}' and status = 'running'`)[0].n}`,
      'Drafting…, Drafting…, Drafting… | 3',
    )
    await shots(page, 'board-three-drafting')
    await until('the three drafts', () => (d1Rows(`select count(*) as n from carousel where board_id = '${secondBoard}' and status = 'draft'`)[0].n === 3 ? true : null), 180_000)
    expectEqual(
      "the board's chat shows a step per carousel, in the order Glendy started them, each done once its draft is written, then Glendy's line",
      await until(
        'the steps done',
        async () => {
          const lines = (await chatLines(glendyPanel)).slice(1)
          return lines.filter((l) => l.startsWith('done Drafted')).length === 3 ? lines.join(' | ') : null
        },
        15_000,
      ),
      [...three.map((t) => `done Drafted a carousel in ${t}`), 'text On it. Each carousel shows on the board as it starts.'].join(' | '),
    )
    expectEqual(
      'the three drafts were written by three tasks of one turn, each with its own style',
      JSON.stringify(
        d1Rows(`select json_extract(k.input, '$.style') as style, k.status, c.status as carousel from glendy_task k join carousel c on c.id = k.carousel_id where k.board_id = '${secondBoard}' order by k.rowid`),
      ),
      JSON.stringify(three.map((style) => ({ style, status: 'done', carousel: 'draft' }))),
    )
    await shots(page, 'board-three-drafted')
    // The composer: the creator's own words on the board. Each message is a turn, and Glendy reads the board's chat and
    // carousels with it. Glendy thinks for a few seconds here, so the box shows its busy state.
    const composer = glendyPanel.getByRole('textbox', { name: 'Message Glendy' })
    const send = glendyPanel.getByRole('button', { name: 'Send' })
    const tasksOnBoard = () => d1Rows(`select count(*) as n from glendy_task where board_id = '${secondBoard}'`)[0].n
    await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/slide-delay?ms=6000`, { method: 'POST' })
    await composer.fill('Thanks, these look great!')
    // The drafting turn may still be ending; Enter does nothing until Send is enabled.
    await until('Send enabled', async () => ((await send.isEnabled()) ? true : null), 30_000)
    await composer.press('Enter')
    await glendyPanel.getByText("Glendy is on your last message. Send once it's done.").waitFor()
    await composer.fill('One more?')
    expectEqual(
      "while Glendy answers, the creator can type in the box but not send, the box says why, and the board keeps its carousels with no prep card",
      `${await composer.inputValue()} | ${await send.isDisabled()} | ${await cards.count()} | ${await carouselsArea.getByRole('status').count()}`,
      'One more? | true | 3 | 0',
    )
    await shots(page, 'composer-busy')
    await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/slide-delay?ms=0`, { method: 'POST' })
    const thanks = 'text Happy to help! Ask me for a carousel and I will start one on the board.'
    await until('Send enabled again', async () => ((await chatLines(glendyPanel)).at(-1) === thanks && (await send.isEnabled()) ? true : null), 30_000)
    expectEqual(
      "Enter sends the creator's message, which shows in the chat, and Glendy answers a message that asks for no carousel with a line",
      `${await glendyPanel.getByRole('listitem').filter({ hasText: /^Thanks, these look great!$/ }).count()} | ${(await chatLines(glendyPanel)).at(-1)} | ${tasksOnBoard()}`,
      `1 | ${thanks} | 3`,
    )
    await composer.fill('One more carousel in "Verify bold", please.')
    await send.click()
    await until('a fourth card on the board', async () => ((await cards.count()) === 4 ? true : null), 60_000)
    await until('the fourth draft', () => (d1Rows(`select count(*) as n from carousel where board_id = '${secondBoard}' and status = 'draft'`)[0].n === 4 ? true : null), 120_000)
    expectEqual(
      "Send starts Glendy on the creator's words: it drafts one more carousel in the style named, which shows on the board, and empties the box",
      await until(
        'the new step done',
        async () => {
          const lines = (await chatLines(glendyPanel)).slice(-2)
          return lines[0]?.startsWith('done') ? `${lines.join(' | ')} | ${JSON.stringify(d1Rows(`select json_extract(input, '$.style') as style from glendy_task where board_id = '${secondBoard}' order by rowid desc limit 1`)[0].style)} | ${await composer.inputValue()}` : null
        },
        15_000,
      ),
      'done Drafted a carousel in Verify bold | text On it. Each carousel shows on the board as it starts. | "Verify bold" | ',
    )
    const asked = ((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as FakeAiRequest[])
      .flatMap((r) => (r.provider === 'anthropic' && r.agent === 'board' && r.turn === 1 ? [r] : []))
      .at(-1)
    expectEqual(
      "Glendy reads the board's chat so far, the three messages, with the board's carousels as they are",
      `${asked?.asks} | ${asked?.carousels?.match(/"state":"drafted"/g)?.length}`,
      '3 | 3',
    )
    await shots(page, 'board-composer')
    // The canvas: dragging a carousel moves it and saves its spot without opening it; a double-click opens it.
    const moving = cards.first()
    const movingId = (await moving.getAttribute('href'))!.split('/').at(-1)!
    const worldSpot = () => moving.evaluate((a: HTMLElement) => `${a.style.left} ${a.style.top}`)
    // Once the turn has ended and the canvas has stopped fitting new carousels, so the carousel holds still under the pointer.
    await until('the turn to end', () => (d1Rows(`select count(*) as n from glendy_turn where board_id = '${secondBoard}' and status in ('queued', 'waiting_for_sources', 'running')`)[0].n === 0 ? true : null), 30_000)
    let last = ''
    const from = await until(
      'the canvas to settle',
      async () => {
        await page.waitForTimeout(300)
        const box = (await moving.boundingBox())!
        const now = JSON.stringify(box)
        const still = now === last
        last = now
        return still ? box : null
      },
      10_000,
    )
    // By its header: dragging a slide copies the slide instead (PR 9). The header is the card's last child.
    const header = (await moving.locator(':scope > div:last-child').boundingBox())!
    await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2)
    await page.mouse.down()
    await page.mouse.move(header.x + header.width / 2 + 120, header.y + header.height / 2 + 60, { steps: 6 })
    await page.mouse.up()
    const saved = await until(
      'the dropped spot in D1',
      () => {
        const row = d1Rows(`select board_x as x, board_y as y from carousel where id = '${movingId}'`)[0]
        return row?.x != null ? `${row.x}px ${row.y}px` : null
      },
      10_000,
    )
    const to = (await moving.boundingBox())!
    expectEqual(
      'dragging a carousel on the canvas by its header moves it with the pointer and saves its spot in D1, without opening it',
      `${Math.abs(to.x - from.x - 120) <= 1 && Math.abs(to.y - from.y - 60) <= 1} | ${await worldSpot()} | ${new URL(page.url()).pathname}`,
      `true | ${saved} | /carousels/${secondBoard}`,
    )
    await shots(page, 'board-canvas-moved')
    await page.reload()
    await moving.waitFor()
    expectEqual('the carousel stays where it was dropped after a reload', await worldSpot(), saved)
    await hydrated(page, 'section[aria-label=Carousels] a')
    await cards.first().dblclick()
    await page.waitForURL(`${BASE}/carousels/${secondBoard}/${movingId}`)
    await page.locator('[data-canvas]').waitFor({ timeout: 60_000 })
    ok('a double-click on a carousel on the canvas opens its editor')
    expectEqual(
      "a carousel's editor shows only its own task's work: one brief, in one of the three styles",
      (await Promise.all(['Verify voice', 'Verify bold', 'Verify soft'].map((t) => glendyPanel.getByText(`Use my style "${t}".`).count()))).reduce((a, b) => a + b, 0),
      1,
    )
    expectEqual(
      'Convert on a converted post makes a second board on the same post, and its drafts are written without processing the post again',
      JSON.stringify([
        d1Rows(`select count(*) as n from board_source where post_id = '${pickedPost}'`)[0].n,
        JSON.stringify([
          ...d1Rows(`select process_status as status, process_attempt as attempt from post where id = '${pickedPost}'`),
          ...d1Rows(`select id from post_asset where post_id = '${pickedPost}' order by id`),
        ]),
      ]),
      JSON.stringify([2, processedBefore]),
    )
    await shots(page, 'second-board')
    // Tag and edit: @ in the box lists what the creator can tag, and All carousels tags every drafted carousel. Glendy
    // edits each in its own task, and each change is a revision the creator undoes in the editor like their own.
    await page.goto(`${BASE}/carousels/${secondBoard}`)
    await hydrated(page, 'section[aria-label=Carousels] a')
    const titlesBefore = d1Rows(`select id, title from carousel where board_id = '${secondBoard}' order by created_at, id`).map((r) => ({ id: String(r.id), title: String(r.title) }))
    const slidesOnBoard = d1Rows(`select count(*) as n from carousel_slide s join carousel c on c.id = s.carousel_id where c.board_id = '${secondBoard}' and s.selected = 1`)[0].n
    const tagList = glendyPanel.getByRole('listbox', { name: 'Tag a carousel or slide' })
    await composer.fill('@')
    await tagList.waitFor()
    const listed = await tagList.getByRole('option').count()
    await tagList.getByRole('option', { name: 'All carousels' }).click()
    expectEqual(
      'typing @ lists All carousels, each carousel and each of its slides; a pick shows as a chip and takes the @ out of the box',
      `${listed} | ${(await glendyPanel.getByRole('list', { name: 'Tagged' }).getByRole('listitem').allInnerTexts()).join(', ')} | ${JSON.stringify(await composer.inputValue())}`,
      `${1 + titlesBefore.length + Number(slidesOnBoard)} | All carousels | ""`,
    )
    await composer.fill('Make the titles punchier')
    await shots(page, 'board-tagged')
    await composer.press('Enter')
    const edited = titlesBefore.map((c) => `${c.title} (edited)`)
    await until(
      'every edit task done',
      () => (d1Rows(`select count(*) as n from glendy_task where board_id = '${secondBoard}' and kind = 'edit' and status = 'done'`)[0].n === titlesBefore.length ? true : null),
      120_000,
    )
    expectEqual(
      'Send with All carousels starts an edit task per carousel, each saving one agent revision with its task; the chat shows each edit done, and the message its chips',
      await until(
        'the edit steps done',
        async () => {
          const steps = (await chatLines(glendyPanel)).filter((l) => l.startsWith('done Edited'))
          if (steps.length < titlesBefore.length) return null
          const chips = await glendyPanel.getByRole('list', { name: 'Your conversation with Glendy' }).getByRole('list', { name: 'Tagged' }).last().getByRole('listitem').allInnerTexts()
          const revisions = d1Rows(
            `select r.carousel_id as id, count(*) as n from carousel_revision r join glendy_task k on k.id = r.task_id where r.actor_via = 'agent' and k.carousel_id = r.carousel_id and k.board_id = '${secondBoard}' group by r.carousel_id`,
          )
          return JSON.stringify([
            titlesBefore.map((c) => revisions.find((r) => r.id === c.id)?.n ?? 0),
            d1Rows(`select title from carousel where board_id = '${secondBoard}' order by created_at, id`).map((r) => r.title),
            [...steps].sort(),
            [...chips].sort(),
          ])
        },
        15_000,
      ),
      JSON.stringify([titlesBefore.map(() => 1), edited, edited.map((t) => `done Edited "${t}"`).sort(), [...edited].sort()]),
    )
    await shots(page, 'board-edited')
    const undone = titlesBefore[0]
    await page.goto(`${BASE}/carousels/${secondBoard}/${undone.id}`)
    await page.locator('[data-canvas]').waitFor({ timeout: 60_000 })
    await hydrated(page, 'button[aria-label=Undo]')
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    expectEqual(
      "Undo in the editor steps back through Glendy's edit like the creator's own: the title is what it was, by a revision that undoes the agent's",
      await until(
        'the undo',
        () => {
          const [last] = d1Rows(
            `select r.actor_via as via, (select actor_via from carousel_revision u where u.carousel_id = r.carousel_id and u.revision = r.undoes) as of, c.title from carousel_revision r join carousel c on c.id = r.carousel_id where r.carousel_id = '${undone.id}' order by r.revision desc limit 1`,
          )
          return last?.of ? JSON.stringify(last) : null
        },
        15_000,
      ),
      JSON.stringify({ via: 'web', of: 'agent', title: undone.title }),
    )
    // Canvas tags: a click on a slide or a carousel's title tags it in the message box, shift-click adds or removes, a
    // plain click replaces the canvas's tags but keeps the @ ones, and a click on empty canvas clears the canvas's.
    await page.goto(`${BASE}/carousels/${secondBoard}`)
    await hydrated(page, 'section[aria-label=Carousels] a')
    const chips = () => glendyPanel.locator('form').getByRole('list', { name: 'Tagged' }).getByRole('listitem').allInnerTexts().catch(() => [])
    const tagCard = async (i: number) => {
      const card = cards.nth(i)
      return { card, id: (await card.getAttribute('href'))!.split('/').at(-1)!, title: (await card.getAttribute('aria-label'))!, slide: card.locator('[data-slide]').first() }
    }
    const tagA = await tagCard(1)
    const tagB = await tagCard(2)
    await tagA.slide.click()
    expectEqual(
      "a click on a slide on the canvas tags it in the message box, and shows it selected, without opening the editor",
      `${(await chips()).join(', ')} | ${await tagA.slide.getAttribute('data-tagged')} | ${new URL(page.url()).pathname}`,
      `${tagA.title} › Slide 1 | true | /carousels/${secondBoard}`,
    )
    // The header is the card's last child; slides hold <p>s of their own.
    await tagB.card.locator(':scope > div:last-child p').first().click({ modifiers: ['Shift'] })
    expectEqual(
      "shift-click on another carousel's title adds it as a second tag, and shows it selected",
      `${(await chips()).join(', ')} | ${await tagB.card.getAttribute('data-tagged')}`,
      `${tagA.title} › Slide 1, ${tagB.title} | true`,
    )
    await shots(page, 'board-canvas-tagged')
    await composer.fill('@')
    // Titles repeat, so pick by place: the list starts with All carousels, then the carousels in canvas order.
    await tagList.getByRole('option').nth(2).click()
    await tagB.slide.click()
    expectEqual(
      'a plain click replaces the canvas tags with the one clicked, and keeps the carousel tagged with @',
      `${(await chips()).join(', ')} | ${await tagA.slide.getAttribute('data-tagged')} | ${await tagB.card.getAttribute('data-tagged')}`,
      `${tagA.title}, ${tagB.title} › Slide 1 | null | null`,
    )
    await page.locator('[data-board-canvas]').click({ position: { x: 8, y: 8 } })
    expectEqual('a click on empty canvas clears the canvas tags and keeps the @ tag', `${(await chips()).join(', ')} | ${await tagB.slide.getAttribute('data-tagged')}`, `${tagA.title} | null`)
    await tagB.card.locator(':scope > div:last-child p').first().click()
    await tagB.slide.click({ modifiers: ['Shift'] })
    // Read before the send, since Glendy's edit may give the slide a new id.
    const slideB = await tagB.slide.getAttribute('data-slide')
    await composer.fill('Tighten these up')
    // Glendy's last turn on the board may still be ending, which keeps Send off for a moment.
    await until('Send enabled', async () => ((await send.isEnabled()) ? true : null), 30_000)
    await composer.press('Enter')
    expectEqual(
      'Send with canvas tags saves them on the message as refs, next to the @ tag',
      await until(
        'the tagged message in D1',
        () => {
          const [m] = d1Rows(`select refs from chat_message where board_id = '${secondBoard}' and role = 'user' and refs is not null order by seq desc limit 1`)
          return m?.refs && JSON.parse(String(m.refs)).slideIds.length ? String(m.refs) : null
        },
        10_000,
      ),
      JSON.stringify({ carouselIds: [tagA.id, tagB.id], slideIds: [slideB], sourceIds: [] }),
    )
    await until('the tagged turn to end', () => (d1Rows(`select count(*) as n from glendy_turn where board_id = '${secondBoard}' and status in ('queued', 'waiting_for_sources', 'running')`)[0].n === 0 ? true : null), 120_000)
    // Alternates: Add alternate in the editor saves a copy of the slide in its slot. The board's canvas stacks it faded
    // under its slide, a click tags it, and Use this makes it the slide; Undo in the editor swaps them back, and
    // deleting the slide makes the alternate the slide.
    await page.goto(`${BASE}/carousels/${secondBoard}/${undone.id}`)
    await page.locator('[data-canvas]').waitFor({ timeout: 60_000 })
    await hydrated(page, 'button[aria-label=Undo]')
    const inspector = page.getByRole('region', { name: 'Inspector' })
    const [firstSlide] = d1Rows(
      `select s.id, s.slot_id as slot from carousel_slide s join carousel_slot t on t.carousel_id = s.carousel_id and t.id = s.slot_id where s.carousel_id = '${undone.id}' and s.selected = 1 order by t.position limit 1`,
    )
    const revisionBefore = Number(d1Rows(`select revision from carousel where id = '${undone.id}'`)[0].revision)
    await inspector.getByRole('button', { name: 'Add alternate' }).click()
    expectEqual(
      'Add alternate in the editor saves an unselected slide in the same slot as the slide, as one revision, and lists it with Use this',
      await until(
        'the alternate in D1',
        async () => {
          const added = d1Rows(`select slot_id as slot, selected from carousel_slide where carousel_id = '${undone.id}' and selected = 0`)
          const [last] = d1Rows(`select revision, ops from carousel_revision where carousel_id = '${undone.id}' order by revision desc limit 1`)
          if (!added.length || Number(last.revision) === revisionBefore) return null
          const ops = (JSON.parse(String(last.ops)) as { op: string }[]).map((o) => o.op)
          return JSON.stringify([added.length, added[0].slot === firstSlide.slot, added[0].selected, Number(last.revision) - revisionBefore, ops, await inspector.locator('[data-alternate]').count()])
        },
        15_000,
      ),
      JSON.stringify([1, true, 0, 1, ['slide.addAlternate'], 1]),
    )
    const altId = String(d1Rows(`select id from carousel_slide where carousel_id = '${undone.id}' and selected = 0`)[0].id)
    await shots(page, 'editor-alternates')
    // The carousel dragged earlier keeps its spot and may sit over the stack; the canvas places the rest by row.
    d1Rows(`update carousel set board_x = null, board_y = null where board_id = '${secondBoard}'`)
    await page.goto(`${BASE}/carousels/${secondBoard}`)
    await hydrated(page, 'section[aria-label=Carousels] a')
    const altCard = page.locator(`[data-board-canvas] a[href$="/${undone.id}"]`)
    const altTitle = (await altCard.getAttribute('aria-label'))!
    const stacked = altCard.locator('[data-alternate]')
    const slotTop = altCard.locator('[data-slide]').first()
    expectEqual(
      'the board canvas stacks the alternate faded under its slide',
      await until(
        'the alternate on the canvas',
        async () => {
          if ((await stacked.count()) !== 1) return null
          const [top, under] = [await slotTop.boundingBox(), await stacked.boundingBox()]
          const below = Boolean(top && under && under.y >= top.y + top.height && Math.abs(under.x - top.x) < 1)
          // The canvas may still be laying out; wait for it to settle below.
          if (!below) return null
          return JSON.stringify([await stacked.getAttribute('data-slide'), await stacked.evaluate((el) => getComputedStyle(el).opacity), below])
        },
        15_000,
      ),
      JSON.stringify([altId, '0.5', true]),
    )
    await stacked.click()
    expectEqual(
      'a click on the alternate tags it in the message box as an alternate of its slide',
      `${(await chips()).join(', ')} | ${await stacked.getAttribute('data-tagged')}`,
      `${altTitle} › Slide 1 (alternate 1) | true`,
    )
    await shots(page, 'board-alternate')
    await page.locator(`[data-use-alternate="${altId}"]`).click()
    const flags = () => d1Rows(`select id, selected from carousel_slide where id in ('${firstSlide.id}', '${altId}') order by selected desc, id`).map((r) => [r.id, r.selected])
    expectEqual(
      'Use this on the canvas swaps the selected flags in D1, and the canvas shows the alternate as the slide with the old one faded under it',
      await until(
        'the swap',
        async () => {
          const shown = [await slotTop.getAttribute('data-slide'), await stacked.getAttribute('data-slide')]
          return shown[0] === altId ? JSON.stringify([flags(), shown]) : null
        },
        15_000,
      ),
      JSON.stringify([
        [
          [altId, 1],
          [firstSlide.id, 0],
        ],
        [altId, firstSlide.id],
      ]),
    )
    await shots(page, 'board-alternate-used')
    await page.goto(`${BASE}/carousels/${secondBoard}/${undone.id}`)
    await page.locator('[data-canvas]').waitFor({ timeout: 60_000 })
    await hydrated(page, 'button[aria-label=Undo]')
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    expectEqual(
      'Undo in the editor swaps the selected flags back',
      await until('the undo of Use this', () => (flags()[0]?.[0] === firstSlide.id ? JSON.stringify(flags()) : null), 15_000),
      JSON.stringify([
        [firstSlide.id, 1],
        [altId, 0],
      ]),
    )
    await inspector.getByRole('button', { name: 'Delete slide' }).click()
    expectEqual(
      'Delete slide on a slide with an alternate deletes it and makes the alternate the slide, in the same slot',
      await until(
        'the promotion',
        () => {
          const rows = d1Rows(`select id, slot_id as slot, selected from carousel_slide where id in ('${firstSlide.id}', '${altId}')`)
          return rows.length === 1 ? JSON.stringify(rows) : null
        },
        15_000,
      ),
      JSON.stringify([{ id: altId, slot: firstSlide.slot, selected: 1 }]),
    )
    // vary_slide: the creator tags a slide and asks for versions; Glendy's vary task adds them as alternates in the
    // slide's slot, unselected, each change an agent revision with the task, and the canvas stacks them under it.
    await page.goto(`${BASE}/carousels/${secondBoard}`)
    await hydrated(page, 'section[aria-label=Carousels] a')
    await altCard.locator('[data-slide]').first().click()
    expectEqual('a click on the slide tags it for the ask', (await chips()).join(', '), `${altTitle} › Slide 1`)
    await composer.fill('Make 2 versions of this slide')
    await until('Send enabled', async () => ((await send.isEnabled()) ? true : null), 30_000)
    await composer.press('Enter')
    await until(
      'the vary task done',
      () => (d1Rows(`select status from glendy_task where board_id = '${secondBoard}' and kind = 'vary'`)[0]?.status === 'done' ? true : null),
      120_000,
    )
    const [varyTask] = d1Rows(`select id, input from glendy_task where board_id = '${secondBoard}' and kind = 'vary'`)
    expectEqual(
      "Send asking for 2 versions of a tagged slide starts a vary task on it, which adds 2 unselected slides in the slide's slot as agent revisions with its task; the chat shows the step done",
      await until(
        'the versions',
        async () => {
          const steps = (await chatLines(glendyPanel)).filter((l) => l.startsWith('done Made'))
          if (!steps.length) return null
          const added = d1Rows(`select slot_id as slot, selected from carousel_slide where carousel_id = '${undone.id}' and selected = 0`)
          const ops = d1Rows(`select ops from carousel_revision where carousel_id = '${undone.id}' and actor_via = 'agent' and task_id = '${varyTask.id}'`).flatMap((r) =>
            (JSON.parse(String(r.ops)) as { op: string }[]).map((o) => o.op),
          )
          const { slideId, count } = JSON.parse(String(varyTask.input)) as { slideId: string; count: number }
          return JSON.stringify([slideId, count, added.map((a) => [a.slot === firstSlide.slot, a.selected]), ops, steps])
        },
        15_000,
      ),
      JSON.stringify([
        altId,
        2,
        [
          [true, 0],
          [true, 0],
        ],
        ['slide.addAlternate', 'slide.addAlternate'],
        [`done Made 2 versions of slide 1 of "${altTitle}"`],
      ]),
    )
    expectEqual(
      'the board canvas stacks both versions faded under the slide',
      await until(
        'the versions on the canvas',
        async () => {
          if ((await stacked.count()) !== 2) return null
          const top = await slotTop.boundingBox()
          const under = await Promise.all([0, 1].map((i) => stacked.nth(i).boundingBox()))
          return JSON.stringify(under.map((b) => Boolean(top && b && b.y >= top.y + top.height && Math.abs(b.x - top.x) < 1)))
        },
        15_000,
      ),
      JSON.stringify([true, true]),
    )
    await shots(page, 'board-varied')
    // Stitching: with slides tagged on the canvas, New carousel makes a carousel of copies of them in the order tagged.
    // Dragging a slide onto another carousel's slide copies it into that slot as an alternate.
    const selectedSlides = (carouselId: string) =>
      d1Rows(
        `select s.id from carousel_slide s join carousel_slot t on t.carousel_id = s.carousel_id and t.id = s.slot_id where s.carousel_id = '${carouselId}' and s.selected = 1 order by t.position`,
      ).map((r) => String(r.id))
    /** A slide's layers without their ids: what a copy keeps. */
    const layersOf = (slideId: string) =>
      (JSON.parse(String(d1Rows(`select content from carousel_slide where id = '${slideId}'`)[0].content)) as { id: string }[]).map(({ id: _, ...layer }) => layer)
    const drafted = d1Rows(`select id, aspect from carousel where board_id = '${secondBoard}' and status = 'draft' order by created_at, id`)
    const pair = drafted.flatMap((a, i) => drafted.slice(i + 1).flatMap((b) => (a.aspect === b.aspect ? [[String(a.id), String(b.id)]] : []))).at(0)
    if (!pair) throw new Error('no two drafted carousels of one shape on the board')
    const picks = [selectedSlides(pair[1]).at(-1)!, selectedSlides(pair[0])[0]]
    const canvasSlide = (id: string) => page.locator(`[data-board-canvas] [data-slide="${id}"]`)
    await canvasSlide(picks[0]).click()
    await canvasSlide(picks[1]).click({ modifiers: ['Shift'] })
    const stitchButton = page.getByRole('button', { name: 'New carousel from 2 slides' })
    expectEqual('tagging two slides of two carousels on the canvas offers New carousel from 2 slides', `${(await chips()).length} | ${await stitchButton.count()}`, '2 | 1')
    await shots(page, 'board-stitch-picked')
    const carouselsBefore = new Set(d1Rows(`select id from carousel where board_id = '${secondBoard}'`).map((r) => String(r.id)))
    await stitchButton.click()
    const stitchedId = await until(
      'the stitched carousel in D1',
      () => d1Rows(`select id from carousel where board_id = '${secondBoard}' and status = 'draft'`).map((r) => String(r.id)).find((id) => !carouselsBefore.has(id)) ?? null,
      15_000,
    )
    const stitchedCard = page.locator(`[data-board-canvas] a[href$="/${stitchedId}"]`)
    const stitchedSlides = selectedSlides(stitchedId)
    expectEqual(
      "New carousel makes a drafted carousel on the board titled Stitched carousel, with copies of the picks in the order tagged under new ids, shows it on the canvas and clears the tags",
      await until(
        'the stitched carousel on the canvas',
        async () =>
          (await stitchedCard.locator('[data-slide]').count()) === 2
            ? JSON.stringify([
                d1Rows(`select title, revision from carousel where id = '${stitchedId}'`)[0],
                stitchedSlides.map(layersOf),
                stitchedSlides.filter((id) => picks.includes(id)).length,
                d1Rows(`select count(*) as n from carousel_slide where carousel_id = '${stitchedId}' and selected = 0`)[0].n,
                (await chips()).length,
              ])
            : null,
        15_000,
      ),
      JSON.stringify([{ title: 'Stitched carousel', revision: 1 }, picks.map(layersOf), 0, 0, 0]),
    )
    await shots(page, 'board-stitched')
    // Drag the first pick onto the stitched carousel's first slide, once the canvas has stopped fitting it in.
    let lastBoxes = ''
    const [fromBox, toBox] = await until(
      'the canvas to settle',
      async () => {
        await page.waitForTimeout(300)
        const boxes = [await canvasSlide(picks[0]).boundingBox(), await stitchedCard.locator('[data-slide]').first().boundingBox()]
        const now = JSON.stringify(boxes)
        const still = now === lastBoxes
        lastBoxes = now
        return still && boxes[0] && boxes[1] ? [boxes[0], boxes[1]] : null
      },
      10_000,
    )
    const fromSpot = d1Rows(`select board_x as x, board_y as y from carousel where id = '${pair[1]}'`)[0]
    const revisionBeforeCopy = Number(d1Rows(`select revision from carousel where id = '${stitchedId}'`)[0].revision)
    await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2, { steps: 12 })
    expectEqual(
      "dragging a slide over another carousel's slide shows that slide as the drop target",
      await page.locator('[data-board-canvas] [data-drop-target]').getAttribute('data-slide'),
      stitchedSlides[0],
    )
    await shots(page, 'board-slide-dragging')
    await page.mouse.up()
    const stitchedAlternate = stitchedCard.locator('[data-alternate]')
    expectEqual(
      "dropping it copies the slide under a new id into that slot as an unselected alternate, as one slide.addAlternate revision, stacked faded under the slide; the slide's own carousel stays put",
      await until(
        'the copied alternate',
        async () => {
          const [copy] = d1Rows(
            `select id, selected, slot_id = (select slot_id from carousel_slide where id = '${stitchedSlides[0]}') as same_slot from carousel_slide where carousel_id = '${stitchedId}' and selected = 0`,
          )
          if (!copy || (await stitchedAlternate.count()) !== 1) return null
          const revisions = d1Rows(`select ops from carousel_revision where carousel_id = '${stitchedId}' and revision > ${revisionBeforeCopy}`).map((r) =>
            (JSON.parse(String(r.ops)) as { op: string }[]).map((o) => o.op),
          )
          const [top, under] = [await stitchedCard.locator('[data-slide]').first().boundingBox(), await stitchedAlternate.boundingBox()]
          return JSON.stringify([
            copy.id !== picks[0],
            copy.selected,
            copy.same_slot,
            layersOf(String(copy.id)),
            revisions,
            await stitchedAlternate.evaluate((el) => getComputedStyle(el).opacity),
            Boolean(top && under && under.y >= top.y + top.height),
            d1Rows(`select board_x as x, board_y as y from carousel where id = '${pair[1]}'`)[0],
            new URL(page.url()).pathname,
          ])
        },
        15_000,
      ),
      JSON.stringify([true, 0, 1, layersOf(picks[0]), [['slide.addAlternate']], '0.5', true, fromSpot, `/carousels/${secondBoard}`]),
    )
    await shots(page, 'board-slide-copied')
    await page.goto(`${BASE}/carousels/${secondBoard}/${undone.id}`)
    await page.locator('[data-canvas]').waitFor({ timeout: 60_000 })
    // Deleting its carousels leaves the empty board, with Make slides and Delete; Delete removes the board.
    for (let left = 5; left > 0; left--) {
      if (left < 5) {
        await until(`${left} cards on the board`, async () => ((await cards.count()) === left ? true : null), 10_000)
        await cards.first().dblclick()
        await page.locator('[data-canvas]').waitFor()
      }
      await page.getByRole('button', { name: 'Carousel menu' }).click()
      await page.getByRole('menuitem', { name: 'Delete carousel' }).click()
      await page.getByRole('button', { name: 'Yes, delete' }).click()
      await page.waitForURL(`${BASE}/carousels/${secondBoard}`)
    }
    await page.getByRole('heading', { name: 'No carousels here yet' }).waitFor()
    await shots(page, 'board-empty')
    const secondPrefix = `brands/${String(d1Rows(`select brand_id as b from board where id = '${secondBoard}'`)[0].b)}/boards/${secondBoard}/`
    // The same board with its source failed shows the failure, with Try again and Delete. Restored after the delete.
    d1Rows(`update post set process_status = 'failed', process_error_code = 'post_unavailable' where id = '${pickedPost}'`)
    await page.reload()
    await page.getByRole('alert').getByText(failedCopy).waitFor()
    await hydrated(page, 'main button')
    expectEqual(
      'an empty board whose source failed shows the failure with Try again, and Delete',
      `${await page.getByRole('button', { name: 'Try again' }).count()} ${await page.getByRole('button', { name: 'Delete', exact: true }).count()}`,
      '1 1',
    )
    await shots(page, 'board-failed')
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('button', { name: 'Yes, delete' }).click()
    await page.waitForURL(`${BASE}/carousels`)
    d1Rows(`update post set process_status = 'ready', process_error_code = null where id = '${pickedPost}'`)
    expectEqual(
      "Delete on the failed board removes it and its photos, and leaves the first board and the post's files",
      JSON.stringify([
        d1Rows(`select count(*) as n from board where id = '${secondBoard}'`)[0].n,
        d1Rows(`select count(*) as n from photo where board_id = '${secondBoard}'`)[0].n,
        r2Keys(secondPrefix).length,
        d1Rows(`select count(*) as n from board where id = '${boardId}'`)[0].n,
        Number(d1Rows(`select count(*) as n from post_asset where post_id = '${pickedPost}'`)[0].n) > 0,
      ]),
      JSON.stringify([0, 0, 0, 1, true]),
    )

    const stranger = await browser.newContext()
    const strangerPage = await stranger.newPage()
    await strangerPage.goto(`${BASE}/signup`)
    await strangerPage.getByLabel('Email').fill(`verify+${run}-other@example.com`)
    await strangerPage.getByLabel('Password').fill(user.password)
    since = serverLog.length
    await submitWhenTurnstileReady(strangerPage, 'Create account')
    await strangerPage.getByLabel('Code').fill(await codeSentTo(() => serverLog, `verify+${run}-other@example.com`, since))
    await strangerPage.getByRole('button', { name: 'Create account' }).click()
    await strangerPage.waitForURL(`${BASE}/onboarding/you`)
    expectEqual(
      "another signed-in user, and a request without a session, get 404 for the board's source video",
      `${(await strangerPage.request.get(BASE + assetPath)).status()} ${(await fetch(BASE + assetPath)).status}`,
      '404 404',
    )
    await stranger.close()

    const held = heldInR2(boardId)
    // Delete every carousel from its editor's title menu, which goes back to the board.
    await page.goto(boardUrl)
    for (let left = 3; left > 0; left--) {
      await until(`${left} cards on the board`, async () => ((await cards.count()) === left ? true : null), 10_000)
      await cards.first().dblclick()
      await page.waitForURL(editorUrl)
      await page.locator('[data-canvas]').waitFor()
      await page.getByRole('button', { name: 'Carousel menu' }).click()
      await page.getByRole('menuitem', { name: 'Delete carousel' }).click()
      await page.getByRole('button', { name: 'Yes, delete' }).click()
      await page.waitForURL(boardUrl)
    }
    await page.getByRole('heading', { name: 'No carousels here yet' }).waitFor()
    ok('deleting each carousel from its editor goes back to the board, and the last leaves it with Make slides and Delete')
    await hydrated(page, 'main button')
    await page.getByRole('button', { name: 'Make slides' }).click()
    await cards.first().waitFor({ timeout: 60_000 })
    ok('Make slides stays on the board, where the new carousel shows once Glendy drafts it')
    const madeId = (await cards.first().getAttribute('href'))!.split('/').at(-1)!
    await cards.first().dblclick()
    await page.waitForURL(editorUrl)
    await page.locator('[data-canvas]').waitFor({ timeout: 60_000 })
    expectEqual(
      'Make slides writes a new draft on the board from the default request',
      JSON.stringify(d1Rows(`select m.content from glendy_task k join glendy_turn t on t.id = k.turn_id join chat_message m on m.id = t.trigger_message_id where k.carousel_id = '${madeId}'`)[0]?.content).includes(
        'Turn this video into an Instagram carousel.',
      ),
      true,
    )
    await page.getByRole('button', { name: 'Carousel menu' }).click()
    await page.getByRole('menuitem', { name: 'Delete carousel' }).click()
    await page.getByRole('button', { name: 'Yes, delete' }).click()
    await page.getByRole('heading', { name: 'No carousels here yet' }).waitFor()
    await hydrated(page, 'main button')
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('button', { name: 'Yes, delete' }).click()
    await page.waitForURL(`${BASE}/carousels`)
    await page.getByRole('heading', { name: 'Your best videos, now swipeable' }).waitFor()
    expectEqual(
      'Delete asks first, removes the board, and returns to the empty list',
      d1Rows(`select count(*) as n from board where id = '${boardId}'`)[0].n,
      0,
    )
    verifyR2Cleared(held)

    // Zero or many sources: a board from several videos, a board from the creator's words alone, and a failed source
    // taken off its board. Real Apify would cost a run per video, so only against the fake server.
    if (!LIVE_APIFY_URL) {
      console.log('\nZero or many sources (fake Apify server)')
      type Asked = Extract<FakeAiRequest, { provider: 'anthropic' }>
      const askedSince = async (from: number) =>
        ((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as FakeAiRequest[]).slice(from).filter((r): r is Asked => r.provider === 'anthropic')
      const askedCount = async () => ((await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as FakeAiRequest[]).length
      const turnOf = (board: string) => d1Rows(`select status, attempt, error_code as error from glendy_turn where board_id = '${board}' order by created_at desc limit 1`)[0] ?? {}
      const aside = page.getByRole('complementary', { name: 'Selected video' })
      // Videos never converted, newest first. A pick's accessible name keeps its kind first.
      const unconverted = grid.getByRole('button', { name: /^Video(?!.*Converted)/ })
      const picks = () => new URL(page.url()).searchParams.get('post')?.split(',') ?? []
      const selectMultiple = page.getByRole('button', { name: 'Select multiple' })
      const pickList = aside.getByRole('list', { name: 'Picked videos' }).getByRole('listitem')
      /** Each picked card's number in grid order, `-` for a card with none. */
      const pickNumbers = async () =>
        (await grid.getByRole('button', { pressed: true }).allTextContents()).map((t) => /Pick (\d+)/.exec(t)?.[1] ?? '-').join(',')
      /** Picks None in a Styles picker, so the request names no style. */
      async function noStyle(scope: Locator) {
        await scope.getByRole('combobox', { name: /^Style/ }).click()
        await page.getByRole('listbox', { name: 'Styles' }).getByRole('option', { name: /^None/ }).click()
        await page.keyboard.press('Escape')
      }
      /** Picks the next `n` unconverted @dana.kim videos, with their processing reset for a rerun, and returns their ids. */
      async function pickVideos(n: number) {
        await page.goto(`${BASE}/carousels/new`)
        await hydrated(page, 'main [role=group] button')
        await filterBy('@dana.kim · TikTok')
        // The filter's posts load before the toggle, so the filter's navigation can't drop ?multi=1.
        await unconverted.first().waitFor()
        await selectMultiple.click()
        await page.waitForURL((url) => url.searchParams.get('multi') === '1')
        for (let i = 0; i < n; i++) {
          await unconverted.nth(i).click()
          await page.waitForURL((url) => url.searchParams.get('post')?.split(',').length === i + 1)
        }
        for (const id of picks()) {
          d1Rows(`delete from board where id in (select board_id from board_source where post_id = '${id}')`)
          d1Rows(`delete from post_asset where post_id = '${id}'`)
          d1Rows(`update post set process_status = null, process_error_code = null where id = '${id}'`)
        }
        return picks()
      }
      const boardFromUrl = async () => {
        await page.waitForURL((url) => /^\/carousels\/(?!new$)[^/]+$/.test(url.pathname))
        return new URL(page.url()).pathname.split('/').at(-1)!
      }

      // One click shows one video; Select multiple picks several, numbered in pick order.
      await page.goto(`${BASE}/carousels/new`)
      await hydrated(page, 'main [role=group] button')
      await filterBy('@dana.kim · TikTok')
      await unconverted.nth(0).click()
      await page.waitForURL((url) => url.searchParams.has('post'))
      const firstShown = picks()[0]
      await unconverted.nth(1).click()
      await page.waitForURL((url) => url.searchParams.get('post') !== firstShown)
      const shown = picks()[0]
      expectEqual(
        'a plain click shows one video alone, and a click on another replaces it, with Select multiple off and no numbers',
        `${picks().length} | ${await grid.getByRole('button', { pressed: true }).count()} | ${await pickNumbers()} | ${await selectMultiple.getAttribute('aria-pressed')} | ${await pickList.count()}`,
        '1 | 1 | - | false | 0',
      )
      await shots(page, 'picker-single')
      await selectMultiple.click()
      await page.waitForURL((url) => url.searchParams.get('multi') === '1')
      await unconverted.nth(2).click()
      await pickList.nth(1).waitFor()
      expectEqual(
        'Select multiple makes the video shown pick 1, a click then adds pick 2, and each picked card shows its number',
        `${await selectMultiple.getAttribute('aria-pressed')} | ${picks().length} | ${picks()[0] === shown} | ${await pickNumbers()}`,
        'true | 2 | true | 1,2',
      )
      await shots(page, 'picker-multi')
      await page.reload()
      await hydrated(page, 'main [role=group] button')
      await pickList.nth(1).waitFor()
      expectEqual(
        'a reload keeps Select multiple on (?multi=1) with the numbered picks',
        `${await selectMultiple.getAttribute('aria-pressed')} | ${await pickNumbers()}`,
        'true | 1,2',
      )
      await selectMultiple.click()
      await page.waitForURL((url) => !url.searchParams.has('multi'))
      // The URL changes before the page renders it, so wait for the picks list to empty.
      await pickList.first().waitFor({ state: 'detached' })
      expectEqual(
        'turning Select multiple off keeps only the first pick, shown alone',
        `${JSON.stringify(picks())} | ${await grid.getByRole('button', { pressed: true }).count()} | ${await pickNumbers()} | ${await pickList.count()}`,
        `${JSON.stringify([shown])} | 1 | - | 0`,
      )
      await unconverted.nth(3).click({ modifiers: ['ControlOrMeta'] })
      await page.waitForURL((url) => url.searchParams.get('multi') === '1')
      await pickList.nth(1).waitFor()
      expectEqual(
        '⌘-click on another video turns Select multiple on with the shown video as pick 1 and that one as pick 2',
        `${await selectMultiple.getAttribute('aria-pressed')} | ${picks().length} | ${picks()[0] === shown} | ${await pickNumbers()}`,
        'true | 2 | true | 1,2',
      )
      await selectMultiple.click()
      await page.waitForURL((url) => !url.searchParams.has('multi'))
      // The URL changes before the page renders it, so wait for the picks list to empty.
      await pickList.first().waitFor({ state: 'detached' })
      // A long press on touch, held past 450 ms: the click on release must not take the new pick off again.
      await unconverted.nth(4).evaluate(async (card) => {
        const touch = { bubbles: true, pointerType: 'touch', pointerId: 7, isPrimary: true }
        card.dispatchEvent(new PointerEvent('pointerdown', touch))
        await new Promise((r) => setTimeout(r, 600))
        card.dispatchEvent(new PointerEvent('pointerup', touch))
        ;(card as HTMLButtonElement).click()
      })
      await page.waitForURL((url) => url.searchParams.get('multi') === '1')
      await pickList.nth(1).waitFor()
      expectEqual(
        'a long press on touch does the same, and the click on release changes nothing',
        `${await selectMultiple.getAttribute('aria-pressed')} | ${picks().length} | ${picks()[0] === shown} | ${await pickNumbers()}`,
        'true | 2 | true | 1,2',
      )

      // Two videos on one board.
      await pickVideos(3)
      const picked3 = picks()
      expectEqual(
        'with Select multiple on, clicking video cards picks each in turn: the panel lists them in pick order and Convert says how many',
        `${await pickList.count()} | ${await page.getByRole('button', { name: 'Convert 3 videos' }).count()}`,
        '3 | 1',
      )
      await aside.getByRole('button', { name: /^Remove / }).nth(2).click()
      await page.waitForURL((url) => url.searchParams.get('post')?.split(',').length === 2)
      const two = picks()
      expectEqual(
        "a pick's Remove takes it off the list and out of ?post=, keeping the others in order",
        `${JSON.stringify(two)} | ${await until('the list drops the pick', async () => ((await pickList.count()) === 2 ? 2 : null), 10_000)}`,
        `${JSON.stringify(picked3.slice(0, 2))} | 2`,
      )
      await noStyle(aside)
      const convertTwo = page.getByRole('button', { name: 'Convert 2 videos' })
      await convertTwo.waitFor()
      await shots(page, 'picker-two-videos')
      const before = await askedCount()
      await convertTwo.click()
      const twoBoard = await boardFromUrl()
      expectEqual(
        'Convert 2 videos makes one board with both videos as its sources, in pick order',
        JSON.stringify(d1Rows(`select post_id as post from board_source where board_id = '${twoBoard}' order by created_at`).map((r) => r.post)),
        JSON.stringify(two),
      )
      await until('the two-video turn', () => (turnOf(twoBoard).status === 'done' ? true : null), 300_000)
      expectEqual(
        "the turn processes each video as its own step, then Glendy drafts a carousel",
        await until(
          'the steps done',
          async () => {
            // The creator's message is no line here, so every step counts.
            const lines = await chatLines(glendyPanel)
            return lines.some((l) => l.startsWith('done Drafted')) ? lines.filter((l) => l.startsWith('done')).map((l) => l.replace(/ @\S+/, '')).join(' | ') : null
          },
          15_000,
        ),
        'done Processed video | done Processed video | done Drafted a carousel',
      )
      expectEqual(
        "Glendy and the draft each read both videos, each under its own header",
        JSON.stringify([...new Set((await askedSince(before)).filter((r) => r.agent !== 'edit').map((r) => `${r.agent}: ${r.sources.map((s) => s.slice(0, 13)).join(', ')}`))].sort()),
        JSON.stringify(['board: Source 1 of 2, Source 2 of 2', 'draft: Source 1 of 2, Source 2 of 2']),
      )
      await cards.first().waitFor({ timeout: 60_000 })
      await shots(page, 'board-two-videos')

      // A board from the creator's words alone.
      await page.goto(`${BASE}/carousels/new`)
      await hydrated(page, 'main [role=group] button')
      const scratch = page.getByRole('region', { name: 'Start from scratch' })
      await scratch.getByRole('button', { name: 'Start from scratch' }).click()
      const scratchGo = scratch.getByRole('button', { name: 'Start from scratch' })
      await noStyle(scratch)
      expectEqual('Start from scratch waits for words', await scratchGo.isDisabled(), true)
      const words = 'A carousel on three bread myths: crumb, crust and starter.'
      await scratch.getByLabel('What should the carousel say?').fill(words)
      await until('Start from scratch enabled', async () => ((await scratchGo.isEnabled()) ? true : null), 5_000)
      await shots(page, 'picker-from-scratch')
      await scratchGo.click()
      const scratchBoard = await boardFromUrl()
      await page.getByRole('heading', { name: 'From scratch' }).waitFor()
      await until('the scratch turn', () => (turnOf(scratchBoard).status === 'done' ? true : null), 180_000)
      await cards.first().waitFor({ timeout: 60_000 })
      expectEqual(
        "Start from scratch makes a board with no sources, whose first message is the creator's words, and Glendy drafts from them",
        JSON.stringify([
          d1Rows(`select count(*) as n from board_source where board_id = '${scratchBoard}'`)[0].n,
          String(d1Rows(`select content from chat_message where board_id = '${scratchBoard}' order by seq limit 1`)[0]?.content).includes(words),
          d1Rows(`select status from carousel where board_id = '${scratchBoard}'`).map((r) => r.status),
        ]),
        JSON.stringify([0, true, ['draft']]),
      )
      await shots(page, 'board-from-scratch')

      // A second video that fails to download fails the turn; Remove and continue takes it off and finishes without it.
      const [kept, broken] = await pickVideos(2)
      const permalink = String(d1Rows(`select permalink from post where id = '${broken}'`)[0].permalink)
      d1Rows(`update post set permalink = '${permalink}?private' where id = '${broken}'`)
      await noStyle(aside)
      await page.getByRole('button', { name: 'Convert 2 videos' }).click()
      const failBoard = await boardFromUrl()
      await until('the failed turn', () => (turnOf(failBoard).status === 'failed' ? true : null), 300_000)
      const removeAndContinue = carouselsArea.getByRole('button', { name: 'Remove and continue' })
      await removeAndContinue.waitFor({ timeout: 15_000 })
      expectEqual(
        "a source that fails fails the turn, and its card offers Remove and continue beside Try again, with no Pick another video while the board has another",
        `${turnOf(failBoard).error} | ${await removeAndContinue.count()} | ${await carouselsArea.getByRole('button', { name: 'Try again' }).count()} | ${await carouselsArea.getByRole('link', { name: 'Pick another video' }).count()}`,
        'post_unavailable | 1 | 1 | 0',
      )
      await shots(page, 'board-source-failed')
      await hydrated(page, 'section[aria-label=Carousels] button')
      await removeAndContinue.click()
      await until('the turn run again', () => (turnOf(failBoard).status === 'done' ? true : null), 300_000)
      await cards.first().waitFor({ timeout: 60_000 })
      expectEqual(
        'Remove and continue takes the failed video off the board and runs the same turn again, which drafts from the other',
        JSON.stringify([d1Rows(`select post_id as post from board_source where board_id = '${failBoard}'`).map((r) => r.post), turnOf(failBoard), d1Rows(`select count(*) as n from carousel where board_id = '${failBoard}' and status = 'draft'`)[0].n]),
        JSON.stringify([[kept], { status: 'done', attempt: 2, error: null }, 1]),
      )
      await shots(page, 'board-source-removed')
      d1Rows(`update post set permalink = '${permalink}', process_status = null, process_error_code = null where id = '${broken}'`)

      // More videos on that board: + Video opens the picker in a sheet, each video added waits as a chip above the
      // message box, a chip's remove takes its video off, and the next message's turn processes the rest.
      const addVideo = glendyPanel.getByRole('button', { name: '+ Video' })
      await until('+ Video enabled', async () => ((await addVideo.isEnabled()) ? true : null), 60_000)
      await addVideo.click()
      const sheet = page.getByRole('dialog', { name: 'Add videos' })
      const danaChip = sheet.getByRole('button', { name: '@dana.kim · TikTok' })
      await danaChip.click()
      const onThisBoard = sheet.getByRole('button', { name: /^Video.*On this board/ })
      await until(
        "the sheet's grid shows @dana.kim's videos",
        async () => ((await danaChip.getAttribute('aria-pressed')) === 'true' && !(await sheet.getByText('Loading your videos…').count()) && (await onThisBoard.count()) ? true : null),
        15_000,
      )
      expectEqual(
        'the Add videos sheet shows the video already on the board picked, and it cannot be clicked',
        `${await onThisBoard.count()} | ${await onThisBoard.first().getAttribute('aria-pressed')} | ${await onThisBoard.first().isDisabled()}`,
        '1 | true | true',
      )
      const fresh = sheet.getByRole('button', { name: /^Video(?!.*(Converted|On this board))/ })
      await fresh.nth(0).click()
      await fresh.nth(1).click()
      const addTwo = sheet.getByRole('button', { name: 'Add 2 videos' })
      await addTwo.waitFor()
      await shots(page, 'board-add-videos')
      await addTwo.click()
      await sheet.waitFor({ state: 'hidden' })
      const unsentChips = glendyPanel.getByRole('list', { name: 'Videos for your next message' }).getByRole('listitem')
      await until('two chips', async () => ((await unsentChips.count()) === 2 ? true : null), 15_000)
      const added = d1Rows(`select post_id as post from board_source where board_id = '${failBoard}' and post_id != '${kept}' order by created_at`).map((r) => String(r.post))
      expectEqual(
        'Add 2 videos saves both as sources of the board, each a chip above the message box, and starts no turn',
        JSON.stringify([added.length, await unsentChips.count(), d1Rows(`select count(*) as n from glendy_turn where board_id = '${failBoard}'`)[0].n]),
        JSON.stringify([2, 2, 1]),
      )
      await shots(page, 'board-unsent-videos')
      await unsentChips.nth(1).getByRole('button', { name: /^Remove / }).click()
      await until('one chip', async () => ((await unsentChips.count()) === 1 ? true : null), 15_000)
      expectEqual(
        "a chip's remove takes its video off the board before the message is sent",
        JSON.stringify(d1Rows(`select post_id as post from board_source where board_id = '${failBoard}' order by created_at`).map((r) => r.post)),
        JSON.stringify([kept, added[0]]),
      )
      // Processed from scratch, as a video never converted would be.
      d1Rows(`delete from post_asset where post_id = '${added[0]}'`)
      d1Rows(`update post set process_status = null, process_error_code = null where id = '${added[0]}'`)
      const beforeAdded = await askedCount()
      await composer.fill('One more carousel, from both videos.')
      await until('Send enabled', async () => ((await send.isEnabled()) ? true : null), 30_000)
      await composer.press('Enter')
      await until('the chip goes once the message is sent', async () => ((await unsentChips.count()) === 0 ? true : null), 15_000)
      const turnsOnFailBoard = () => d1Rows(`select count(*) as n from glendy_turn where board_id = '${failBoard}'`)[0].n
      await until('the turn with the added video', () => (turnsOnFailBoard() === 2 && turnOf(failBoard).status === 'done' ? true : null), 300_000)
      expectEqual(
        "the next message's turn processes the added video as its own step, and Glendy reads both videos under their headers",
        JSON.stringify([
          await until(
            'the steps done',
            async () => {
              const done = (await chatLines(glendyPanel)).filter((l) => l.startsWith('done Processed')).length
              return done === 3 ? done : null
            },
            15_000,
          ),
          [...new Set((await askedSince(beforeAdded)).filter((r) => r.agent === 'board').map((r) => r.sources.map((s) => s.slice(0, 13)).join(', ')))],
        ]),
        JSON.stringify([3, ['Source 1 of 2, Source 2 of 2']]),
      )
      for (const board of [twoBoard, scratchBoard, failBoard]) d1Rows(`delete from board where id = '${board}'`)
    }

    await page.getByRole('navigation', { name: 'App' }).getByRole('link', { name: 'Posts' }).click()
    await page.waitForURL(`${BASE}/posts`)

    console.log('\nManaging connected accounts on /posts')
    const brandConnections = `select a.handle, a.display_name as name, c.status, (select count(*) from connection_token t where t.connection_id = c.id) as tokens
      from social_connection c join social_account a on a.id = c.social_account_id join brand b on b.id = c.brand_id
      join user u on u.id = b.owner_user_id where u.email = '${user.email}'`
    const connection = (handle: string) => d1Rows(`${brandConnections} and (a.handle = '${handle}' or a.display_name = '${handle}')`)
    const fakeRevoked = async (port: number) => JSON.stringify(await (await fetch(`http://localhost:${port}/__fake/revoked`)).json())
    // Earlier verify runs leave their brands connected to the same fake hub accounts, which would keep the TikTok grant
    // in use. Disconnect theirs so this run sees the revoke.
    d1Rows(
      `update social_connection set status = 'disconnected' where status <> 'disconnected' and brand_id in
         (select b.id from brand b join user u on u.id = b.owner_user_id where u.email like 'verify+%' and u.email <> '${user.email}')`,
    )
    const sheet = (p: Page) => p.getByRole('dialog', { name: 'Connected accounts' })
    const row = (p: Page, name: string) => sheet(p).getByRole('listitem', { name })
    async function openSheet(p: Page) {
      await hydrated(p, 'main button')
      await p.getByRole('button', { name: /^Accounts/ }).click()
      await sheet(p).waitFor()
    }
    const states = (p: Page) =>
      sheet(p)
        .getByRole('listitem')
        .evaluateAll((items) =>
          items.filter((li) => li.hasAttribute('aria-label')).map((li) => `${li.getAttribute('aria-label')}=${li.querySelector('p + p')?.textContent?.split(' · ')[0]}`),
        )
        // Accounts shared in one login are created in the same second, so their order isn't fixed.
        .then((list) => list.sort().join(','))
    await page.getByRole('button', { name: 'All (5)' }).waitFor()
    // @dana.cooks left posting off on its first consent screen, @dana.makes on a reconnect: both read off.
    await page.getByRole('button', { name: /^Accounts\s*2$/ }).waitFor()
    await openSheet(page)
    expectEqual(
      'the accounts sheet lists every connected account by platform with its state',
      await states(page),
      "@dana.cooks=Posting is off: TikTok didn't allow it. Reconnect and leave posting on to publish from glendy.,@dana.kim=✓ Connected,@dana.makes=Posting is off: Instagram didn't allow it. Reconnect and allow publishing to post from glendy.,@dana.studio=✓ Connected,Dana's Bakery=✓ Connected",
    )
    const makesCover = await page
      .getByRole('region', { name: 'Instagram @dana.makes' })
      .locator('img')
      .first()
      .getAttribute('src')

    const other = await page.context().newPage()
    await other.goto(`${BASE}/posts`)
    await openSheet(other)
    await row(other, '@dana.cooks').getByRole('button', { name: 'Disconnect' }).click()
    await row(other, '@dana.cooks').getByText(/glendy stops syncing it and its posts leave your Posts page/i).waitFor()
    await row(other, '@dana.cooks').getByRole('button', { name: 'Disconnect', exact: true }).last().click()
    await sheet(other).getByText('Disconnected @dana.cooks.').waitFor()
    ok('disconnecting a TikTok account asks first, then confirms in the sheet')
    expectEqual(
      'D1 marks the connection disconnected and its sealed tokens are deleted',
      JSON.stringify(connection('dana.cooks')),
      JSON.stringify([{ handle: 'dana.cooks', name: 'Dana Cooks', status: 'disconnected', tokens: 0 }]),
    )
    expectEqual('the TikTok token is revoked at TikTok', await fakeRevoked(FAKE_TIKTOK_PORT), '["cooks"]')
    await other.close()

    await row(page, '@dana.makes').getByRole('button', { name: 'Disconnect' }).click()
    await row(page, '@dana.makes').getByRole('button', { name: 'Disconnect', exact: true }).last().click()
    await sheet(page).getByText('Disconnected @dana.makes.').waitFor()
    // Sharing @dana.makes again during onboarding moved it to a login of its own, which nothing else holds.
    expectEqual(
      "an Instagram account's Meta login token is revoked once no other connection holds it",
      await fakeRevoked(FAKE_META_PORT),
      '[[{"kind":"instagram","key":"makes"}]]',
    )
    expectEqual("a disconnected account's covers are no longer served to the brand", (await page.request.get(`${BASE}${makesCover}`)).status(), 404)

    d1Rows(
      `update social_connection set status = 'needs_reauth' where id = (select c.id from social_connection c
         join social_account a on a.id = c.social_account_id join brand b on b.id = c.brand_id join user u on u.id = b.owner_user_id
         where u.email = '${user.email}' and a.handle = 'dana.studio' and c.status = 'active')`,
    )
    await page.reload()
    // The Accounts button counts the accounts that need attention.
    await page.getByRole('button', { name: /^Accounts\s*1$/ }).waitFor()
    await openSheet(page)
    await row(page, '@dana.studio').getByText('Glendy lost access. Reconnect to keep syncing.').waitFor()
    await shots(page, 'accounts-lost-access')
    ok('an account that lost access says so and offers Reconnect')
    await row(page, '@dana.studio').getByRole('link', { name: 'Reconnect' }).click()
    await page.waitForURL((url) => url.port === String(FAKE_META_PORT))
    await page.getByLabel('@dana.studio').check()
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL((url) => url.origin === BASE && url.pathname === '/posts')
    await sheet(page).getByText('@dana.studio is connected.').waitFor()
    ok('reconnecting returns to /posts with the sheet open on the result')
    expectEqual(
      'reconnecting brings the same connection back to active with a new token',
      JSON.stringify(connection('dana.studio')),
      JSON.stringify([{ handle: 'dana.studio', name: 'Dana Studio', status: 'active', tokens: 1 }]),
    )
    const kim = row(page, '@dana.kim')
    const kimGrant = () =>
      JSON.stringify(
        d1Rows(
          `select instr(' ' || c.scopes || ' ', ' video.publish ') > 0 as keepsPublishScope,
             (select group_concat(feature, ',') from (select feature from social_connection_feature f where f.connection_id = c.id order by feature)) as features
           from social_connection c join social_account a on a.id = c.social_account_id join brand b on b.id = c.brand_id
           join user u on u.id = b.owner_user_id where u.email = '${user.email}' and a.handle = 'dana.kim' and c.status = 'active'`,
        ),
      )
    await kim.getByRole('switch', { name: 'Publish posts' }).click()
    await kim.getByRole('switch', { name: 'Publish posts', checked: false }).waitFor()
    expectEqual(
      "switching posting off changes only glendy's picks: no trip to TikTok, and its grant stays",
      JSON.stringify([new URL(page.url()).pathname, kimGrant()]),
      JSON.stringify(['/posts', JSON.stringify([{ keepsPublishScope: 1, features: 'view' }])]),
    )
    expectEqual('the last feature on stays on: its switch is disabled', await kim.getByRole('switch', { name: 'View posts' }).isDisabled(), true)
    await shots(page, 'access-switches')
    await kim.getByRole('switch', { name: 'Publish posts' }).click()
    await kim.getByRole('switch', { name: 'Publish posts', checked: true }).waitFor()
    expectEqual('switching posting on again while TikTok still grants it is instant too', kimGrant(), JSON.stringify([{ keepsPublishScope: 1, features: 'publish,view' }]))
    await kim.getByRole('switch', { name: 'View posts' }).click()
    await kim.getByRole('switch', { name: 'View posts', checked: false }).waitFor()
    await page.keyboard.press('Escape')
    const kimPosts = page.getByRole('region', { name: 'TikTok @dana.kim' })
    await kimPosts.getByText(`${siteConfig.name} can't see these posts yet`).waitFor()
    ok('with View posts switched off, Posts locks the account and says what to allow')
    await shot(page, 'access-posts-locked')
    await kimPosts.getByRole('button', { name: 'Turn on View posts' }).click()
    await kimPosts.getByRole('listitem').first().waitFor()
    ok('Turn on View posts brings the posts back without leaving the page')
    await openSheet(page)
    expectEqual(
      "an Instagram account's View posts switch stays on, and says why",
      [await row(page, '@dana.studio').getByRole('switch', { name: 'View posts' }).isDisabled(), await row(page, '@dana.studio').getByText('Always on: everything else needs it.').count()].join(),
      'true,1',
    )
    await row(page, '@dana.studio').getByRole('switch', { name: 'Manage comments' }).click()
    await page.waitForURL((url) => url.port === String(FAKE_META_PORT))
    expectEqual(
      "switching on a feature the grant lacks goes to Meta, asking for the picks plus that feature",
      new URL(page.url()).searchParams.get('config_id'),
      devVars.META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID,
    )
    await page.goto(`${BASE}/posts`)
    await openSheet(page)

    await row(page, "Dana's Bakery").getByRole('button', { name: 'Disconnect' }).click()
    await row(page, "Dana's Bakery").getByRole('button', { name: 'Disconnect', exact: true }).last().click()
    await sheet(page).getByText("Disconnected Dana's Bakery.").waitFor()
    expectEqual(
      "a Facebook Page's login token is revoked at Meta when nothing else uses it",
      await fakeRevoked(FAKE_META_PORT),
      '[[{"kind":"instagram","key":"makes"}],[{"kind":"page","key":"bakery"}]]',
    )
    await page.keyboard.press('Escape')
    await page.waitForURL(`${BASE}/posts`)
    const remaining = 'TikTok @dana.kim,Instagram @dana.studio'
    expectEqual(
      'the analytics page now shows only the accounts still connected',
      await until('the analytics page to drop the disconnected accounts', async () => {
        const shown = await page.getByRole('region').evaluateAll((sections) => sections.map((s) => s.getAttribute('aria-label')).join(','))
        return shown === remaining ? shown : null
      }, 5_000),
      remaining,
    )

    const profileRow = d1Profile(user.email)
    expectEqual(
      'D1 profile and brand rows persisted with the completion flag',
      JSON.stringify(profileRow),
      JSON.stringify({
        verified: 1,
        name: user.name,
        useCase: 'manager',
        heardFrom: 'friend',
        updates: 1,
        completed: 1,
        brands: `${user.name} Studio`,
      }),
    )
    expectEqual('finished user is sent from /onboarding to /posts', await landedOn(page, '/onboarding'), '/posts')
    expectEqual('finished user is sent from /signup to /posts', await landedOn(page, '/signup'), '/posts')

    console.log('\nApp sidebar')
    const nav = page.getByRole('navigation', { name: 'App' })
    expectEqual(
      'the sidebar marks Posts active and links to Carousels, Styles and Auto replies (the flag is on)',
      await nav.locator('li > *').evaluateAll((items) =>
        items
          .map((el) =>
            el.tagName === 'A' ? `${el.getAttribute('href')} ${el.getAttribute('aria-current') ?? 'idle'}` : `${el.textContent} locked`,
          )
          .join(', '),
      ),
      '/posts page, /carousels idle, /styles idle, /replies idle',
    )
    await page.getByRole('complementary').getByText(user.email).waitFor()
    ok('the sidebar shows the signed-in account')
    // A click on server-rendered markup before hydration can be lost.
    await hydrated(page, 'main button')
    await nav.getByRole('link', { name: 'Auto replies' }).click()
    await page.getByRole('heading', { name: 'Auto replies', level: 1 }).waitFor()
    expectEqual('Auto replies opens /replies', new URL(page.url()).pathname, '/replies')
    await page.goto(`${BASE}/posts`)
    await page.setViewportSize({ width: 390, height: 844 })
    await nav.getByRole('link', { name: 'Posts' }).waitFor()
    expectEqual(
      'on a phone the top bar spans the width, the nav sits on its own row below Log out, and nothing scrolls sideways',
      await page.evaluate(() => {
        const bar = document.querySelector('aside')!.getBoundingClientRect()
        const logOut = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Log out')!.getBoundingClientRect()
        const nav = document.querySelector('nav[aria-label=App]')!.getBoundingClientRect()
        return `${bar.top === 0 && bar.width === innerWidth} ${logOut.bottom <= nav.top && nav.bottom <= bar.bottom} ${document.documentElement.scrollWidth <= innerWidth}`
      }),
      'true true true',
    )
    await page.setViewportSize({ width: 1280, height: 720 })

    console.log('\nAuto replies: allow replies on an Instagram account (fake Meta)')
    await page.goto(`${BASE}/replies`)
    const studioReplies = page.getByRole('listitem', { name: '@dana.studio' })
    await studioReplies.getByText('Replies off').waitFor()
    await shots(page, 'replies-off')
    ok('/replies lists the Instagram account with replies off and Allow replies')
    async function allowReplies(choose: (fake: Page) => Promise<void>) {
      await studioReplies.getByRole('link', { name: 'Allow replies' }).click()
      await page.waitForURL((url) => url.port === String(FAKE_META_PORT))
      await choose(page)
      await page.waitForURL((url) => url.origin === BASE && url.pathname === '/replies')
    }
    let consent = ''
    await allowReplies(async (fake) => {
      consent = await fakeConfig(fake)
      await fake.getByLabel('@dana.studio').check()
      await fake.getByLabel('instagram_manage_messages').uncheck()
      await fake.getByRole('button', { name: 'Continue' }).click()
    })
    expectEqual(
      "Allow replies asks for exactly the account's features plus comments: their own configuration",
      consent,
      'fake-instagram-view-publish-comments-config: instagram_basic instagram_content_publish instagram_manage_insights instagram_manage_comments instagram_manage_messages',
    )
    await page.getByText(/Instagram didn't allow both comments and messages for @dana.studio, so replies stay off/).waitFor()
    await studioReplies.getByText('Replies off').waitFor()
    const metaSubscriptions = async () => JSON.stringify(await (await fetch(`http://localhost:${FAKE_META_PORT}/__fake/subscriptions`)).json())
    expectEqual('a partial grant leaves replies off and subscribes nothing', await metaSubscriptions(), '{}')
    await fetch(`http://localhost:${FAKE_META_PORT}/__fake/subscribed-apps?fail=1`, { method: 'POST' })
    await allowReplies(async (fake) => {
      await fake.getByLabel('@dana.studio').check()
      await fake.getByRole('button', { name: 'Continue' }).click()
    })
    await page.getByText("@dana.studio is connected, but Instagram hasn't confirmed comment notifications yet.", { exact: false }).waitFor()
    await studioReplies.getByText('Not confirmed').waitFor()
    await shots(page, 'replies-pending')
    ok("when Meta doesn't confirm the subscription, the account says so and offers Try again")
    await studioReplies.getByRole('button', { name: 'Try again' }).click()
    await studioReplies.getByText('Replies on').waitFor()
    await shots(page, 'replies-on')
    expectEqual(
      'Try again subscribes the account to comments, messages and button taps',
      await metaSubscriptions(),
      JSON.stringify({ '17841400123456789': 'comments,messages,messaging_postbacks' }),
    )
    expectEqual(
      'the connection now holds posting and both reply permissions, and its features say so',
      JSON.stringify(connectionGrant('dana.studio')),
      JSON.stringify([
        {
          scopes: 'instagram_basic instagram_manage_insights instagram_content_publish instagram_manage_comments instagram_manage_messages',
          features: 'publish replies view',
          pending: null,
        },
      ]),
    )

    console.log('\nAuto replies: rules')
    await studioReplies.getByText('Nobody’s said the magic word yet').waitFor()
    const replyRules = () =>
      d1Rows(
        `select r.target, r.media_id is not null as onePost, r.trigger, r.keywords, r.public_replies as replies, r.status
         from reply_rule r join brand b on b.id = r.brand_id join user u on u.id = b.owner_user_id
         where u.email = '${user.email}' order by r.created_at`,
      )
    async function openEditor(link: Promise<void>) {
      await link
      await page.waitForURL((url) => url.pathname.startsWith('/replies/'))
      await hydrated(page, 'main form input')
    }
    await openEditor(studioReplies.getByRole('link', { name: 'New rule' }).click())
    await page.getByLabel('Keywords').fill('link, Recipe')
    await page.getByLabel('Try a comment').fill('Can I get the LINK?')
    await page.getByRole('status').filter({ hasText: '✓ Matches “link”' }).waitFor()
    await page.getByRole('complementary', { name: 'Preview' }).getByText('Thank you! 💙').waitFor()
    await shots(page, 'replies-rule-new')
    ok('the editor tests a comment with the same matcher the server uses, and previews the reply')
    await page.getByLabel('Try a comment').fill('linked in bio')
    await page.getByRole('status').filter({ hasText: 'No match' }).waitFor()
    ok('a keyword matches whole words only ("linked" is not "link")')
    await page.getByRole('button', { name: 'Save rule' }).click()
    await page.waitForURL(`${BASE}/replies`)
    const allPostsRule = studioReplies.getByRole('listitem', { name: 'Rule: All posts' })
    await allPostsRule.getByText('“link”, “recipe”').waitFor()
    expectEqual(
      'D1 holds the rule on, for all posts, with its keywords normalized',
      JSON.stringify(replyRules()),
      JSON.stringify([
        { target: 'all_posts', onePost: 0, trigger: 'keywords', keywords: '["link","recipe"]', replies: '["Thank you! 💙","So glad you’re here!","Appreciate you ✨"]', status: 'active' },
      ]),
    )
    await openEditor(studioReplies.getByRole('link', { name: 'New rule' }).click())
    await page.getByLabel('Keywords').fill('link')
    await page.getByRole('button', { name: 'Save rule' }).click()
    await page.getByRole('alert').filter({ hasText: 'This account already has a rule for all posts. Edit that one.' }).waitFor()
    ok('a second all-posts rule for the account is refused with what to do instead')
    await page.getByRole('radio', { name: 'One post' }).check()
    await page.getByRole('button', { name: 'Choose post' }).click()
    const firstPost = page.getByRole('list', { name: 'Posts' }).getByRole('button').first()
    const pickedCaption = await firstPost.getAttribute('aria-label')
    await firstPost.click()
    await page.getByLabel('Keywords').fill('pasta')
    await page.getByRole('button', { name: 'Save rule' }).click()
    await page.waitForURL(`${BASE}/replies`)
    await studioReplies.getByRole('listitem', { name: `Rule: ${pickedCaption}` }).getByText('“pasta”').waitFor()
    await shots(page, 'replies-rules')
    ok('a rule for one post is made from the account’s imported posts and listed with its caption')
    await openEditor(allPostsRule.getByRole('link', { name: 'Edit' }).click())
    await page.getByRole('radio', { name: 'is any comment' }).check()
    await page.getByRole('button', { name: 'Save rule' }).click()
    await page.waitForURL(`${BASE}/replies`)
    await allPostsRule.getByText('Any comment').waitFor()
    ok('editing a rule switches it to any comment')
    await allPostsRule.getByRole('button', { name: 'Pause' }).click()
    await allPostsRule.getByText('Paused').waitFor()
    await allPostsRule.getByRole('button', { name: 'Resume' }).click()
    await allPostsRule.getByText('On', { exact: true }).waitFor()
    ok('a rule pauses and resumes')
    const postRule = studioReplies.getByRole('listitem', { name: `Rule: ${pickedCaption}` })
    await postRule.getByRole('button', { name: 'Delete' }).click()
    await postRule.getByRole('button', { name: 'Delete rule' }).click()
    await postRule.waitFor({ state: 'detached' })
    expectEqual(
      'deleting asks first, then leaves only the all-posts rule, now for any comment',
      JSON.stringify(replyRules().map((r) => [r.target, r.trigger, r.keywords, r.status])),
      JSON.stringify([['all_posts', 'any_comment', '[]', 'active']]),
    )

    console.log('\nAuto replies: the webhook and public replies (fake Meta signs and delivers)')
    const hook = `${BASE}/api/webhooks/instagram`
    const challenge = await fetch(`${hook}?${new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': devVars.META_WEBHOOK_VERIFY_TOKEN!, 'hub.challenge': '4242' })}`)
    expectEqual("the webhook answers Meta's verification with our verify token", `${challenge.status} ${await challenge.text()}`, '200 4242')
    expectEqual(
      'and refuses another verify token',
      (await fetch(`${hook}?${new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' })}`)).status,
      403,
    )
    expectEqual('an unsigned delivery is refused', (await fetch(hook, { method: 'POST', body: '{"object":"instagram","entry":[]}' })).status, 401)
    const fakeIg = (path: string, params: Record<string, string>) =>
      fetch(`http://localhost:${FAKE_META_PORT}${path}?${new URLSearchParams(params)}`, { method: 'POST' }).then((r) => r.json())
    const studioId = FAKE_INSTAGRAM_ACCOUNTS.studio.id
    const studioPost = fakeInstagramMedia('studio')[0].id
    // The hourly caps are per Instagram account, which every run shares: start each run with them empty.
    d1Rows(`delete from reply_rate where key in ('public:${studioId}', 'private:${studioId}')`)
    const igComment = (text: string, extra: Record<string, string> = {}) =>
      fakeIg('/__fake/instagram/comment', { account: studioId, media: studioPost, from: '17841499999990001', username: 'maya_k', text, ...extra }) as Promise<{ commentId: string; status: number }>
    const fakeSends = async () => (await (await fetch(`http://localhost:${FAKE_META_PORT}/__fake/instagram/sends`)).json()) as FakeSend[]
    // The fake's comment ids start over each run, so every lookup is scoped to this run's user.
    const thisBrand = `select b.id from brand b join user u on u.id = b.owner_user_id where u.email = '${user.email}'`
    const reply_events = () =>
      d1Rows(
        `select e.comment_id as comment, e.commenter_username as who, e.reply_state as state, e.reply_comment_id as replyId from reply_event e
         join brand b on b.id = e.brand_id join user u on u.id = b.owner_user_id where u.email = '${user.email}' order by e.created_at`,
      )
    const loved = await igComment('Love this!')
    expectEqual('a signed comment webhook is accepted', loved.status, 200)
    const replied = await until('the public reply under the comment', async () => (await fakeSends()).find((x) => x.commentId === loved.commentId) ?? null, 30_000)
    expectEqual(
      'the REPLY Workflow posts one of the rule’s replies under the comment, and records it as sent',
      JSON.stringify(await until('the event to read sent', () => { const e = reply_events(); return e[0]?.state === 'sent' ? e : null })),
      JSON.stringify([{ comment: loved.commentId, who: 'maya_k', state: 'sent', replyId: replied.id }]),
    )
    expectEqual('the reply is one of the rule’s three', ['Thank you! 💙', 'So glad you’re here!', 'Appreciate you ✨'].includes(replied.message), true)
    await fakeIg('/__fake/instagram/redeliver', { comment: loved.commentId })
    await igComment('Love this again', {})
    await igComment('my own comment', { from: studioId })
    await igComment('a reply', { parent: loved.commentId, from: '17841499999990002' })
    await new Promise((r) => setTimeout(r, 2_000))
    expectEqual(
      "a replayed webhook, a second comment by the same person on the post, the account's own comment and any reply (ours included) get nothing",
      `${reply_events().length} ${(await fakeSends()).length}`,
      '1 1',
    )
    await page.goto(`${BASE}/replies/activity`)
    const activityRow = page.getByRole('listitem', { name: 'Comment by maya_k' })
    await activityRow.getByText('“Love this!”').waitFor()
    await activityRow.getByText('Replied').waitFor()
    await shots(page, 'replies-activity')
    ok('Activity lists the comment and that it was replied to')

    console.log('\nAuto replies: a private message with a link')
    await page.goto(`${BASE}/replies`)
    await openEditor(page.getByRole('listitem', { name: 'Rule: All posts' }).getByRole('link', { name: 'Edit' }).click())
    await page.getByLabel('Message').fill('Here’s the recipe, enjoy!')
    await page.getByLabel('Link (optional)').fill('http://example.com/recipe')
    await page.getByRole('button', { name: 'Save rule' }).click()
    await page.getByRole('alert').filter({ hasText: 'Use an https:// link.' }).waitFor()
    ok('the editor refuses a link that isn’t https')
    await page.getByLabel('Link (optional)').fill('https://glendy.ai/recipe')
    await page.getByRole('complementary', { name: 'Preview' }).getByText('https://glendy.ai/recipe').waitFor()
    await shots(page, 'replies-rule-message')
    await page.getByRole('button', { name: 'Save rule' }).click()
    await page.waitForURL(`${BASE}/replies`)
    await page.getByRole('listitem', { name: 'Rule: All posts' }).getByText('· sends a message').waitFor()
    const recipeAsk = await igComment('Recipe please?', { from: '17841499999990011', username: 'joe.r' })
    const privateMessage = await until(
      'the private message',
      async () => (await fakeSends()).find((x) => x.kind === 'private' && x.commentId === recipeAsk.commentId) ?? null,
      30_000,
    )
    expectEqual(
      'a matching comment gets the public reply, then one private message with the link on its own line',
      `${(await fakeSends()).filter((x) => x.commentId === recipeAsk.commentId).map((x) => x.kind).join(',')} | ${privateMessage.message}`,
      'public,private | Here’s the recipe, enjoy!\nhttps://glendy.ai/recipe',
    )
    expectEqual(
      'D1 keeps the message id and the thread id Instagram gave the person',
      JSON.stringify(
        await until('the message to read sent', () => {
          const [e] = d1Rows(`select dm_state as state, dm_message_id as id, dm_recipient_id as recipient from reply_event where brand_id in (${thisBrand}) and comment_id = '${recipeAsk.commentId}'`)
          return e?.state === 'sent' ? e : null
        }),
      ),
      JSON.stringify({ state: 'sent', id: privateMessage.id, recipient: privateMessage.recipientId }),
    )
    await page.goto(`${BASE}/replies/activity`)
    const joe = page.getByRole('listitem', { name: 'Comment by joe.r' })
    await joe.getByText('Replied').waitFor()
    await joe.getByText('Message sent').waitFor()
    await shots(page, 'replies-activity-message')
    ok('Activity shows the reply and the message')

    console.log('\nAuto replies: the hourly cap')
    // Fill this hour's and the next hour's public window, so the test can't straddle an hour boundary.
    const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000
    d1Rows(`insert into reply_rate (key, window_start, count) values ('public:${studioId}', ${hour}, 300), ('public:${studioId}', ${hour + 3_600_000}, 300) on conflict (key, window_start) do update set count = 300`)
    const capped = await igComment('Love it', { from: '17841499999990021', username: 'lee.w' })
    const waiting = await until('the reply to wait for the cap', () => {
      const [e] = d1Rows(`select reply_state as state, failure_code as code, wait_until as at from reply_event where brand_id in (${thisBrand}) and comment_id = '${capped.commentId}'`)
      return e?.code === 'waiting_limit' ? e : null
    })
    expectEqual(
      'a comment over the account’s hourly cap waits for the next window instead of sending',
      `${String(waiting.state)} ${Number(waiting.at) > Date.now()} ${(await fakeSends()).some((x) => x.commentId === capped.commentId)}`,
      'none true false',
    )
    await page.goto(`${BASE}/replies/activity`)
    const lee = page.getByRole('listitem', { name: 'Comment by lee.w' })
    await lee.getByText('Reply waiting').waitFor()
    await lee.getByText(/Sends at/).waitFor()
    await shots(page, 'replies-activity-waiting')
    ok('Activity says the reply is waiting and when it goes out')
    d1Rows(`delete from reply_rate where key = 'public:${studioId}'`)

    console.log('\nAuto replies: Ask first, then the link after the tap')
    await page.goto(`${BASE}/replies`)
    await openEditor(page.getByRole('listitem', { name: 'Rule: All posts' }).getByRole('link', { name: 'Edit' }).click())
    await page.getByRole('radio', { name: 'Ask first' }).check()
    await page.getByLabel('First message').fill('Want the recipe? Tap below.')
    await page.getByLabel('Button', { exact: true }).fill('Send it')
    await page.getByLabel('Message with the link').fill('Here you go!')
    await page.getByLabel('Link button', { exact: true }).fill('Open recipe')
    const preview = page.getByRole('complementary', { name: 'Preview' })
    await preview.getByText('After they tap').waitFor()
    await preview.getByText('Open recipe').waitFor()
    await shots(page, 'replies-rule-ask-first')
    await page.getByRole('button', { name: 'Save rule' }).click()
    await page.waitForURL(`${BASE}/replies`)
    await page.getByRole('listitem', { name: 'Rule: All posts' }).getByText('· asks first, then sends a link').waitFor()
    ok('the editor saves Ask first with both messages and buttons, and previews the conversation')
    const ana = await igComment('Recipe!', { from: '17841499999990031', username: 'ana.p' })
    const opening = await until(
      'the button message',
      async () => (await fakeSends()).find((x) => x.kind === 'private' && x.commentId === ana.commentId) ?? null,
      30_000,
    )
    expectEqual(
      'the private reply is the first message, with one button and no link yet',
      JSON.stringify([opening.message, opening.button?.type, opening.button?.title]),
      JSON.stringify(['Want the recipe? Tap below.', 'postback', 'Send it']),
    )
    const linkRow = () => d1Rows(`select link_state as state, postback_sender_id as sender from reply_event where brand_id in (${thisBrand}) and comment_id = '${ana.commentId}'`)[0]
    await until('the link to wait for the tap', () => (linkRow()?.state === 'none' ? true : null))
    await page.goto(`${BASE}/replies/activity`)
    const anaRow = page.getByRole('listitem', { name: 'Comment by ana.p' })
    await anaRow.getByText('Waiting for a tap').waitFor()
    ok('Activity shows the message sent and the link waiting for a tap')
    // The #44/#45 shape: a messaging_postbacks change whose mid is not the message's own, matched by sender and recipient.
    await fakeIg('/__fake/instagram/tap', { comment: ana.commentId, format: 'changes', mid: 'other' })
    const linkSend = await until(
      'the link message',
      async () => (await fakeSends()).find((x) => x.kind === 'link' && x.commentId === ana.commentId) ?? null,
      30_000,
    )
    expectEqual(
      'the tap, reported with another message id, brings the link message to whoever tapped, behind a link button',
      JSON.stringify([linkSend.message, linkSend.recipientId, linkSend.button]),
      JSON.stringify(['Here you go!', opening.recipientId, { type: 'web_url', title: 'Open recipe', url: 'https://glendy.ai/recipe' }]),
    )
    expectEqual(
      'D1 records the link sent, to the tap’s sender',
      JSON.stringify(await until('the link to read sent', () => (linkRow()?.state === 'sent' ? linkRow() : null))),
      JSON.stringify({ state: 'sent', sender: opening.recipientId }),
    )
    await fakeIg('/__fake/instagram/tap', { comment: ana.commentId })
    await new Promise((r) => setTimeout(r, 2_000))
    expectEqual('tapping again sends nothing more', (await fakeSends()).filter((x) => x.kind === 'link' && x.commentId === ana.commentId).length, 1)
    await page.reload()
    await anaRow.getByText('Link sent').waitFor()
    ok('Activity shows the link sent')

    await fakeIg('/__fake/instagram/fail', { send: 'private', failure: 'template' })
    const ben = await igComment('Recipe please', { from: '17841499999990041', username: 'ben.t' })
    const asText = await until(
      'the link as text',
      async () => (await fakeSends()).find((x) => x.kind === 'private' && x.commentId === ben.commentId) ?? null,
      30_000,
    )
    expectEqual(
      'when Instagram refuses the button, the link goes out as text in the one private message',
      JSON.stringify([asText.message, asText.button ?? null]),
      JSON.stringify(['Here you go!\nhttps://glendy.ai/recipe', null]),
    )
    await until('the event to read sent as text', () => (d1Rows(`select link_failure_code as code from reply_event where brand_id in (${thisBrand}) and comment_id = '${ben.commentId}'`)[0]?.code === 'sent_as_text' ? true : null))
    await page.goto(`${BASE}/replies/activity`)
    // A change on server-rendered markup before hydration is lost.
    await hydrated(page, 'main [role=combobox]')
    await pickOption(page, 'Outcome', 'Link sent as text')
    await page.waitForURL((url) => url.searchParams.get('outcome') === 'sent_as_text')
    const filtered = page.getByRole('list', { name: 'Activity' }).getByRole('listitem')
    await page.getByRole('listitem', { name: 'Comment by ana.p' }).waitFor({ state: 'detached' })
    await page.getByRole('listitem', { name: 'Comment by ben.t' }).getByText('Link sent as text').waitFor()
    expectEqual('the outcome filter keeps only the comment whose link went out as text', await filtered.count(), 1)
    await shots(page, 'replies-activity-filtered')
    ok('Activity filters by outcome')

    console.log('\nAuto replies: Reply to comments from a published Instagram post')
    await page.goto(`${BASE}/publish`)
    await hydrated(page, 'main button')
    await page.getByRole('region', { name: 'Recent posts' }).getByRole('link', { name: 'Reply to comments' }).first().click()
    await page.waitForURL((url) => url.pathname === '/replies/new' && url.searchParams.has('media'))
    // The router keeps a numeric-looking string quoted, as JSON, so it reads back as a string.
    const publishedMedia = String(JSON.parse(new URL(page.url()).searchParams.get('media')!))
    await hydrated(page, 'form textarea')
    await page.getByText('A post is chosen.').waitFor()
    await page.getByLabel('Keywords').fill('reel')
    await page.getByRole('button', { name: 'Save rule' }).click()
    await page.waitForURL(`${BASE}/replies`)
    expectEqual(
      'a published Instagram post opens a new rule for that post, and it saves before the post is even imported',
      d1Rows(
        `select count(*) as n from reply_rule r where r.brand_id in (${thisBrand}) and r.target = 'post' and r.media_id = '${publishedMedia}'
         and exists (select 1 from publish_job j where j.brand_id = r.brand_id and j.platform_post_id = r.media_id and j.status = 'published')`,
      )[0].n,
      1,
    )

    await page.goto(`${BASE}/posts`)
    // Log out next: a click on server-rendered markup before hydration is lost.
    await hydrated(page, 'main button')

    console.log('\nReturning user')
    await logOut(page)
    expectEqual('after log out, /posts redirects to /login', await landedOn(page, '/posts'), '/login')

    // A click on server-rendered markup before hydration is lost, and the form never switches to the code.
    await hydrated(page, 'button')
    await page.getByRole('button', { name: 'Email me a login code instead' }).click()
    await page.getByLabel('Email').fill(user.email)
    since = serverLog.length
    await submitWhenTurnstileReady(page, 'Email me a code')
    const signInCode = await codeSentTo(() => serverLog, user.email, since)
    ok(`sign-in code sent through EMAIL binding (code ${signInCode})`)
    await page.getByLabel('Code').fill(signInCode)
    await page.getByRole('button', { name: 'Log in' }).click()
    await page.waitForURL(`${BASE}/posts`)
    ok('email-code login sends a finished user straight to /posts')

    await logOut(page)
    for (const legal of ['privacy', 'terms']) {
      await page.goto(`${BASE}/${legal}`)
      await shot(page, legal)
    }
    await page.goto(`${BASE}/login`)
    await shots(page, 'login')
    await page.getByLabel('Email').fill(user.email)
    await page.getByLabel('Password').fill(user.password)
    await submitWhenTurnstileReady(page, 'Log in')
    await page.waitForURL(`${BASE}/posts`)
    ok('password login sends a finished user straight to /posts')
    await logOut(page)

    console.log('\nSigning up again cannot replace an existing password')
    await page.goto(`${BASE}/signup`)
    await page.getByLabel('Email').fill(user.email)
    await page.getByLabel('Password').fill('a-different-password-456')
    since = serverLog.length
    await submitWhenTurnstileReady(page, 'Create account')
    const repeatCode = await codeSentTo(() => serverLog, user.email, since)
    await page.getByLabel('Code').fill(repeatCode)
    await page.getByRole('button', { name: 'Create account' }).click()
    await page.waitForURL(`${BASE}/posts`)
    ok('existing user who signs up again is just signed in (lands on /posts)')
    await logOut(page)
    await page.goto(`${BASE}/login`)
    await page.getByLabel('Email').fill(user.email)
    await page.getByLabel('Password').fill('a-different-password-456')
    await submitWhenTurnstileReady(page, 'Log in')
    await page.getByRole('alert').waitFor()
    ok('the second sign-up password was not attached (login rejected)')
    await page.getByLabel('Password').fill(user.password)
    await submitWhenTurnstileReady(page, 'Log in')
    await page.waitForURL(`${BASE}/posts`)
    ok('the original password still works')
    await logOut(page)

    console.log('\nNo account needed: skip the connect step, then disconnect the last account')
    const skipper = `verify+skip-${run}@example.com`
    await page.goto(`${BASE}/signup`)
    await page.getByLabel('Email').fill(skipper)
    await page.getByLabel('Password').fill(user.password)
    since = serverLog.length
    await submitWhenTurnstileReady(page, 'Create account')
    await page.getByLabel('Code').fill(await codeSentTo(() => serverLog, skipper, since))
    await page.getByRole('button', { name: 'Create account' }).click()
    await page.waitForURL(`${BASE}/onboarding/you`)
    await hydrated(page, 'input[name=displayName]')
    await page.getByLabel('Your name').fill('Skip Person')
    await page.getByRole('radio', { name: /Creators or brands I manage/ }).check()
    await pickOption(page, 'How did you hear about Glendy?', 'A friend or colleague')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL(`${BASE}/onboarding/brand`)
    await hydrated(page, 'input[name=brandName]')
    await page.getByLabel('Brand name').fill('Skip Studio')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.waitForURL(`${BASE}/onboarding/connect`)
    await page.getByRole('button', { name: 'Skip for now' }).waitFor()
    await hydrated(page, 'button')
    await shots(page, 'onboarding-connect-skip')
    await page.getByRole('button', { name: 'Skip for now' }).click()
    await page.waitForURL(`${BASE}/posts`)
    await page.getByText('No accounts connected yet.').waitFor()
    await shots(page, 'posts-no-accounts')
    ok('Skip for now finishes onboarding and lands on Posts with its no-accounts empty state')
    for (const [path, empty] of [
      ['/publish', 'No connected accounts yet. Connect one, and it shows up here.'],
      ['/carousels/new', 'No connected accounts yet. Connect one, and its videos show up here.'],
      ['/replies', 'No Instagram account yet'],
    ]) {
      await page.goto(`${BASE}${path}`)
      await page.getByText(empty).waitFor()
      await shots(page, `no-accounts${path.replaceAll('/', '-')}`)
    }
    ok('with no accounts, Publish, Video to carousel and Auto replies each show their empty state')

    await page.goto(`${BASE}/posts`)
    await openSheet(page)
    const sheetTiktok = sheet(page).getByRole('region', { name: 'TikTok accounts' })
    await startPicked(sheetTiktok, '+ Add a TikTok account', 'TikTok')
    await page.waitForURL((url) => url.port === String(FAKE_TIKTOK_PORT))
    await page.getByRole('button', { name: 'Authorize as @dana.cooks' }).click()
    await page.waitForURL((url) => url.origin === BASE && url.pathname === '/posts')
    await sheet(page).getByText('@dana.cooks is connected.').waitFor()
    ok('a creator who skipped connects an account later from Accounts on Posts')
    await row(page, '@dana.cooks').getByRole('button', { name: 'Disconnect' }).click()
    await shots(page, 'accounts-disconnect-last')
    await row(page, '@dana.cooks').getByRole('button', { name: 'Disconnect', exact: true }).last().click()
    await sheet(page).getByText('Disconnected @dana.cooks.').waitFor()
    await shots(page, 'accounts-disconnected-last')
    expectEqual(
      "the brand's last account disconnects, leaving it with none",
      JSON.stringify(
        d1Rows(`select c.status from social_connection c join brand b on b.id = c.brand_id join user u on u.id = b.owner_user_id where u.email = '${skipper}'`),
      ),
      JSON.stringify([{ status: 'disconnected' }]),
    )
    await page.keyboard.press('Escape')
    await page.getByText('No accounts connected yet.').waitFor()
    ok('Posts is back to its no-accounts empty state')
  } finally {
    await browser.close()
  }

  console.log('\nRate limiting')
  const codes: number[] = []
  for (let i = 0; i < 8; i++) {
    const res = await fetch(`${BASE}/api/auth/email-otp/send-verification-otp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ email: `limit+${run}@example.com`, type: 'sign-in' }),
    })
    codes.push(res.status)
  }
  expectEqual(`OTP send endpoint returns 429 within 8 rapid calls (got ${codes.join(' ')})`, codes.includes(429), true)

  console.log(`\nPASS: ${checksPassed()} checks`)
}

main()
  .then(() => (process.exitCode = 0))
  .catch((error: unknown) => {
    console.error(`\nFAIL after ${checksPassed()} passing checks:\n  ${error instanceof Error ? error.message : String(error)}`)
    console.error('\n--- last dev server output ---\n' + serverLog.slice(-3000))
    process.exitCode = 1
  })
  .finally(() => {
    fakeTiktok.close()
    fakeMeta.close()
    fakeApify.close()
    fakeAi.close()
    if (server.pid) process.kill(-server.pid, 'SIGTERM')
  })
