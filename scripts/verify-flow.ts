// End-to-end proof of the auth and onboarding flow against a real local Worker.
// Starts its own `vite dev` on a fresh copy of a migrated, seeded local state (scripts/verify-state.ts), drives installed
// Chrome, reads OTP codes from the Email Service binding's local log, and reads D1 and R2 from that state's files.
// Usage: npm run verify:flow   (needs .dev.vars)
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { chromium, type Page } from 'playwright-core'
import { FAKE_AI_PORT, startFakeAi } from './fake-ai.ts'
import { drawSlides, heldInR2, verifyEditor, verifyR2Cleared, verifyUnfinishedDrafts } from './verify-editor.ts'
import { verifyExportAndCaptions } from './verify-export.ts'
import { verifyLandscape } from './verify-landscape.ts'
import { verifySharePost } from './verify-share-post.ts'
import { verifyComposer, verifyYoutubeShort } from './verify-composer.ts'
import { verifyUploadsPage } from './verify-uploads.ts'
import { verifyCalendar, verifyCalendarEmpty, verifyCalendarNoAccounts } from './verify-calendar.ts'
import { verifyShareStyle } from './verify-share-style.ts'
import { verifyPhotoLayers } from './verify-photo-layers.ts'
import { ACCOUNT, type Doc, checksPassed, codeSentTo, failureShot, d1Rows, expectEqual, finishWithAgent, hydrated, logOutFromMenu, ok, r2Keys, r2Object, section, shot, shots, signInAgent, finishWelcomeStory, sleep, submitWhenTurnstileReady, pickOption, timingTable, until } from './verify-harness.ts'
import { FAKE_APIFY_PORT, startFakeApify } from './fake-apify.ts'
import { FAKE_INSTAGRAM_ACCOUNTS, FAKE_META_PORT, FAKE_META_POSTS, fakeInstagramMedia, startFakeMeta, type FakeSend } from './fake-meta.ts'
import { FAKE_LOOPS_KEY, FAKE_LOOPS_PORT, startFakeLoops } from './fake-loops.ts'
import { FAKE_COVER, FAKE_TIKTOK_PORT, startFakeTiktok } from './fake-tiktok.ts'
import { FAKE_YOUTUBE_PORT, startFakeYoutube } from './fake-youtube.ts'
import words from '../src/i18n/locales/en/landing.ts'
import { siteConfig } from '../src/lib/site.ts'
import { freshState } from './verify-state.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'

installFakeDevVarsForVerify(undefined, { LOOPS_API_KEY: FAKE_LOOPS_KEY, LOOPS_API_BASE_URL: `http://localhost:${FAKE_LOOPS_PORT}` })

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
if (devVars.TIKTOK_DIRECT_POST_AUDITED !== 'true') throw new Error('Set TIKTOK_DIRECT_POST_AUDITED=true for the fake TikTok server')
if (devVars.COMMENT_AUTO_REPLY_ENABLED !== 'true') throw new Error('Set COMMENT_AUTO_REPLY_ENABLED=true in .dev.vars, as in .dev.vars.example')
if (!devVars.META_WEBHOOK_VERIFY_TOKEN) throw new Error('Set META_WEBHOOK_VERIFY_TOKEN in .dev.vars, as in .dev.vars.example')
if (devVars.META_AUTH_ORIGIN !== `http://localhost:${FAKE_META_PORT}`) {
  throw new Error('Point the META_* values in .dev.vars at the fake Meta server, as in .dev.vars.example')
}
// VERIFY_APIFY_URL: a public TikTok video or Instagram Reel to scrape with real Apify, which costs one actor run.
// The journey converts a fake post of the same platform pointed at that URL. Without it the conversion runs against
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
  throw new Error(`Point AI_GATEWAY_BASE_URL in .dev.vars at the fake AI server (http://localhost:${FAKE_AI_PORT})`)
}
// --features a,b runs only the blocks those features need, named after .claude/skills/verify/features/<id>.md; sign-up
// and onboarding always run, since every later block drives that user. Each skipped block is named in the output.
// --keep leaves the dev server and the fakes up after a failure, so the failing step can be retried by hand.
const FLOW_FEATURES = ['login-guards', 'brand', 'seo', 'landing', 'auth-onboarding', 'tiktok', 'meta', 'youtube', 'publish', 'calendar', 'carousels', 'media-library', 'analytics', 'replies'] as const
type FlowFeature = (typeof FLOW_FEATURES)[number]
const featureArg = process.argv.indexOf('--features')
const selected = featureArg > 0 ? new Set(process.argv[featureArg + 1]?.split(',').filter(Boolean)) : null
const unknown = [...(selected ?? [])].filter((f) => !FLOW_FEATURES.includes(f as FlowFeature))
if (selected && (!selected.size || unknown.length)) throw new Error(`--features takes a comma-separated list of: ${FLOW_FEATURES.join(', ')}`)
const KEEP = process.argv.includes('--keep')
const stray = process.argv.slice(2).filter((arg, i, args) => arg !== '--keep' && arg !== '--features' && args[i - 1] !== '--features')
if (stray.length) throw new Error(`unknown arguments ${JSON.stringify(stray)}: use --features a,b and --keep`)

/** Starts the section when one of these features needs it, or every section without --features. */
function block(name: string, features: FlowFeature[]) {
  if (selected && !features.some((f) => selected.has(f))) {
    console.log(`\n(skipped) ${name}`)
    return false
  }
  section(name)
  return true
}
const wants = (feature: FlowFeature) => !selected || selected.has(feature)

const fakeTiktok = await startFakeTiktok()
// Delivers signed Instagram webhooks to this app, as Meta would.
const fakeMeta = await startFakeMeta(FAKE_META_PORT, { appOrigin: BASE, appSecret: devVars.META_APP_SECRET ?? '' })
const fakeYoutube = await startFakeYoutube()
const fakeApify = await startFakeApify()
const fakeAi = await startFakeAi()
const fakeLoops = await startFakeLoops()
const STYLE_MARKER = `Verify style ${Date.now()}: one short line per slide.`
if (LIVE_APIFY_URL) console.log(`Real Apify: the conversion scrapes ${LIVE_APIFY_URL}`)
const run = Date.now()
// Each run gets its own migrated, seeded state unless VERIFY_STATE names one; `vite dev` and the D1/R2 reads follow it.
process.env.VERIFY_STATE ??= freshState(run)
console.log(`local state: ${process.env.VERIFY_STATE}`)
const user = { email: `verify+${run}@example.com`, password: 'verify-password-123', name: 'Verify Person' }

let serverLog = ''
let server: ChildProcess
/** `vite dev` on the run's state. `env` adds Worker vars, such as BILLING_ENABLED for the paid-plan checks. */
function startServer(env: Record<string, string> = {}) {
  server = spawn('npx', ['vite', 'dev', '--port', String(PORT), '--strictPort'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, VITE_PUBLIC_SUPPORT_EMAIL: '', VITE_PUBLIC_SUPPORT_BOOKING_URL: '', GLENDY_LOCAL_BINDINGS: '1', ...env },
  })
  server.stdout?.on('data', (d: Buffer) => (serverLog += d.toString()))
  server.stderr?.on('data', (d: Buffer) => (serverLog += d.toString()))
}
startServer()
/** The same state and sessions on a server started with other vars. */
async function restartServer(env: Record<string, string> = {}) {
  const exited = new Promise((resolve) => server.once('exit', resolve))
  if (server.pid) process.kill(-server.pid, 'SIGTERM')
  await exited
  startServer(env)
  await until('dev server', async () => (await fetch(BASE).catch(() => null))?.ok || null, 60_000)
}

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

/** Two noisy 3-second H.264 MP4s from the local ffmpeg: a vertical one of more than two 8 MiB parts, and a small landscape one. */
function shortVideos() {
  const make = (name: string, size: string, crf: string) => {
    const file = join(tmpdir(), `glendy-verify-${process.pid}-${name}.mp4`)
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=30:d=3,noise=alls=60:allf=t`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', crf, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', file])
    const bytes = readFileSync(file)
    rmSync(file)
    return bytes
  }
  return { video: make('tall', '1080x1920', '36'), wide: make('wide', '640x360', '40') }
}

/** A 91-second 360x640 H.264 MP4 at 1 fps from the local ffmpeg: past a Facebook Reel's 90 seconds, and too long to
 *  record in the page. */
function longVideo() {
  const dir = mkdtempSync(join(tmpdir(), 'glendy-long-'))
  const file = join(dir, 'long.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x548cff:s=360x640:r=1:d=91', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file])
  const bytes = readFileSync(file)
  rmSync(dir, { recursive: true })
  return bytes
}

/** A 1080x1350 PNG drawn in the page. */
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
  section('Dev server start')
  await until('dev server', async () => (await fetch(BASE).catch(() => null))?.ok || null, 60_000)
  console.log(`dev server up on ${BASE}`)

  const landing = await statusAndLocation('/')
  if (block('Server-side guards and auth hardening', ['login-guards'])) {
    expectEqual('landing renders', landing.status, 200)
    expectEqual('landing links to sign-up', landing.body.includes('href="/signup"'), true)
    expectEqual('anonymous /accounts redirects to /login', (await statusAndLocation('/accounts')).location, '/login')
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
  }

  if (block('Brand assets and social tags', ['brand'])) {
    const headTags = [
      '<link rel="icon" href="/favicon.ico" sizes="any"/>',
      '<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>',
      '<link rel="manifest" href="/site.webmanifest"/>',
      '<meta name="theme-color" content="#548CFF"/>',
      `<title>${siteConfig.title}</title>`,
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
  }

  if (block('SEO: canonicals, structured data, noindex and crawler files', ['seo'])) {
    const canonicalOf = (html: string) => /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1]
    expectEqual('/ canonical', canonicalOf(landing.body), `${siteConfig.url}/`)
    for (const path of ['/privacy', '/terms']) expectEqual(`${path} canonical`, canonicalOf((await statusAndLocation(path)).body), siteConfig.url + path)
    const ldJson = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(landing.body)?.[1] ?? '{}'
    const graph = (JSON.parse(ldJson) as { '@graph'?: Array<Record<string, unknown>> })['@graph'] ?? []
    expectEqual('landing JSON-LD parses into Organization, WebSite, SoftwareApplication and FAQPage', graph.map((g) => g['@type']).join(), 'Organization,WebSite,SoftwareApplication,FAQPage')
    expectEqual('landing JSON-LD claims no offers, ratings or reviews', graph.filter((g) => 'offers' in g || 'aggregateRating' in g || 'review' in g).length, 0)
    const noindex = '<meta name="robots" content="noindex, nofollow"/>'
    expectEqual('/login is noindex', (await statusAndLocation('/login')).body.includes(noindex), true)
    const missing = await statusAndLocation('/no-such-page')
    expectEqual('the 404 page is noindex', `${missing.status} ${missing.body.includes(noindex)}`, '404 true')
    const crawlerFiles: Array<[string, string, string]> = [
      ['/robots.txt', 'text/plain; charset=utf-8', `Sitemap: ${siteConfig.url}/sitemap.xml`],
      ['/sitemap.xml', 'application/xml; charset=utf-8', `<loc>${siteConfig.url}/terms</loc>`],
      ['/llms.txt', 'text/plain; charset=utf-8', `start free at ${siteConfig.url}/signup`],
    ]
    for (const [path, type, line] of crawlerFiles) {
      const res = await fetch(BASE + path)
      expectEqual(`${path} serves ${type} with ${line}`, `${res.status} ${res.headers.get('content-type')} ${(await res.text()).includes(line)}`, `200 ${type} true`)
    }
  }

  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  let failing: Page | undefined
  try {
    // VERIFY_VIDEO=<dir>: records the main page there as webm, and stamps each line of output with the video's time,
    // so a PR can cut the clip of the flow it changed.
    const recording = process.env.VERIFY_VIDEO
    const page = await (await browser.newContext(recording ? { recordVideo: { dir: recording, size: { width: 1280, height: 720 } } } : {})).newPage()
    failing = page
    if (recording) {
      const start = Date.now()
      const log = console.log
      // A section's title starts with a blank line, which goes before the stamp.
      console.log = (first?: unknown, ...rest: unknown[]) => {
        const gap = typeof first === 'string' && first.startsWith('\n')
        log(`${gap ? '\n' : ''}[${((Date.now() - start) / 1000).toFixed(1)}s]`, gap ? first.slice(1) : first, ...rest)
      }
    }

    if (block('Landing: Get started opens sign-up', ['landing'])) {
      await page.goto(BASE)
      await page.getByRole('main').getByRole('link', { name: words.ctaStart }).first().click()
      await page.waitForURL(`${BASE}/signup`)
      await page.getByRole('heading', { name: 'Create your account' }).waitFor()
      ok(`the hero's "${words.ctaStart}" opens /signup`)
    }

    section('New user: sign up -> verify email -> onboarding -> app')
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
    await page.waitForURL(`${BASE}/onboarding/welcome`)
    ok('new user lands on the welcome story after entering the code')
    await hydrated(page, 'main button')
    await page.getByRole('heading', { name: 'Give your AI agents the tools to make beautiful carousels' }).waitFor()
    await page.getByText('One video, two posts').waitFor()
    for (const next of [2, 3]) {
      await page.getByRole('button', { name: 'Next slide' }).click()
      await page.getByText(`${next}/9`, { exact: true }).waitFor()
    }
    await page.getByRole('group', { name: '9 slides' }).press('ArrowLeft')
    await page.getByText('2/9', { exact: true }).waitFor()
    const pager = page.getByRole('group', { name: '9 slides' })
    const at = () => pager.evaluate((el) => el.scrollLeft / el.clientWidth)
    await until('the pager resting on slide 2', async () => (Math.abs((await at()) - 1) < 0.01 ? true : null))
    await pager.hover()
    await page.mouse.wheel(260, 0)
    await sleep(1000)
    const rest = await at()
    expectEqual('a trackpad swipe moves on and rests on a slide, not between two', rest > 1 && Math.abs(rest - Math.round(rest)) < 0.01, true)
    ok("the first screen's carousel swipes with its buttons and arrow keys, and the story stays put")
    await shots(page, 'onboarding-welcome')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('heading', { name: 'Made to pair with your existing AI subscription' }).waitFor()
    ok('the story opens on the promise, and Continue moves to the next screen')
    expectEqual('the story has no Skip', await page.getByRole('button', { name: 'Skip' }).count(), 0)
    const savedScreen = () => d1Rows(`select p.welcome_screen as screen from onboarding_progress p join user u on u.id = p.user_id where u.email = '${user.email}'`)[0]?.screen
    const onScreen = (n: number) => page.getByText(`Screen ${n} of 8`).waitFor({ state: 'attached' })
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByRole('button', { name: 'Continue' }).click()
    await onScreen(4)
    // Screen 3 was saved on the way here too, so wait for this one before going back.
    await until('screen 4 to be saved', () => (savedScreen() === 'carousel' ? true : null))
    await page.keyboard.press('ArrowLeft')
    await onScreen(3)
    await until('the story screen to be saved', () => (savedScreen() === 'posts' ? true : null))
    await page.reload()
    await onScreen(3)
    await shots(page, 'onboarding-welcome-resumed')
    ok('a reload stays on the story screen last seen, after going back too')
    const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 } })
    const second = await phone.newPage()
    await second.goto(`${BASE}/login`)
    await second.getByText('Screen 3 of 8').waitFor({ state: 'attached' })
    await phone.close()
    ok('a second browser opens the story on that screen')
    expectEqual('unfinished user is sent from /accounts to the welcome story', await landedOn(page, '/accounts'), '/onboarding/welcome')
    expectEqual('unfinished user is sent from /login to the welcome story', await landedOn(page, '/login'), '/onboarding/welcome')
    expectEqual('step 1 user cannot skip ahead to connect', await landedOn(page, '/onboarding/connect'), '/onboarding/welcome')
    expectEqual('About you stays closed until the story is finished', await landedOn(page, '/onboarding/you'), '/onboarding/welcome')
    await page.goto(`${BASE}/onboarding`)
    await finishWelcomeStory(page, BASE)
    ok('the last screen leaves the welcome story for About you')
    expectEqual('a finished story is not shown again', await landedOn(page, '/onboarding'), '/onboarding/you')

    await hydrated(page, 'input[name=displayName]')
    await shots(page, 'onboarding-you')
    await page.getByLabel('Your name').fill(user.name)
    await page.getByRole('radio', { name: /Creators or brands I manage/ }).check()
    await pickOption(page, 'How did you hear about Glendy?', 'A friend or colleague')
    const wantsUpdates = page.getByRole('checkbox', { name: /^email me tips and product updates/ })
    expectEqual('the product updates box starts checked', await wantsUpdates.isChecked(), true)
    /** Presses Continue on About you, and waits for the request it makes to Loops. */
    const continueAndSync = async (request: string) => {
      const sent = fakeLoops.requests.length
      await page.getByRole('button', { name: 'Continue' }).click()
      await page.waitForURL(`${BASE}/onboarding/brand`)
      await until(`Loops to get ${request}`, async () => fakeLoops.requests.slice(sent).includes(request) || null)
    }
    const backToAboutYou = async () => {
      await page.goto(`${BASE}/onboarding/you`)
      await hydrated(page, 'input[name=displayName]')
    }
    await wantsUpdates.uncheck()
    await continueAndSync('GET /contacts/find')
    ok('About you saves and moves to the brand step')
    expectEqual('unchecking the box adds nobody to Loops', fakeLoops.contacts.size, 0)
    await backToAboutYou()
    expectEqual('the box shows the saved choice', await wantsUpdates.isChecked(), false)
    await wantsUpdates.check()
    await continueAndSync('PUT /contacts/update')
    const contact = () => [...fakeLoops.contacts.values()].map(({ email, firstName, lastName, subscribed }) => ({ email, firstName, lastName, subscribed }))
    expectEqual('checking it adds them to Loops', JSON.stringify(contact()), JSON.stringify([{ email: user.email, firstName: 'Verify', lastName: 'Person', subscribed: true }]))
    await backToAboutYou()
    await wantsUpdates.uncheck()
    await continueAndSync('PUT /contacts/update')
    expectEqual('unchecking it later unsubscribes them', contact()[0].subscribed, false)
    await backToAboutYou()
    await wantsUpdates.check()
    await continueAndSync('PUT /contacts/update')
    expectEqual('checking it again resubscribes them', contact()[0].subscribed, true)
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
    const why = page.getByRole('button', { name: 'Do I have to connect my account?' })
    const reasons = page.getByRole('region', { name: "You don't have to, but here's what you get if you do" })
    await hydrated(page, 'main button, button')
    await why.hover()
    expectEqual(
      'hovering the badge says what connecting is for, comment auto-replies included while they are on',
      (await reasons.getByRole('listitem').locator('p:first-child').allInnerTexts()).join(', '),
      'See all your posts and stats, Turn posted videos into carousels, Publish and schedule posts, Auto-reply to comments Beta',
    )
    await shots(page, 'onboarding-connect-why')
    await page.keyboard.press('Escape')
    await reasons.waitFor({ state: 'detached' })
    await page.mouse.move(0, 0)
    await why.focus()
    await page.keyboard.press('Enter')
    await reasons.waitFor()
    await page.getByRole('heading', { level: 1 }).click()
    await reasons.waitFor({ state: 'detached' })
    ok('Escape and a click elsewhere close it, and Enter opens it')

    // Helpers the gated blocks below share (see block()).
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
    const sheet = (p: Page) => p.getByRole('dialog', { name: 'Connected accounts' })
    const row = (p: Page, name: string) => sheet(p).getByRole('listitem', { name })
    async function openSheet(p: Page) {
      await hydrated(p, 'main button')
      await p.getByRole('button', { name: /^Accounts/ }).click()
      await sheet(p).waitFor()
    }
    /** Gives the user a connected agent straight in D1, and takes it away again. */
    const addAgent = () => {
      const expiry = Date.now() + 3600_000
      d1Rows(`insert into mcp_oauth_client (id, name, redirect_uris) values ('vf_client', 'claude-code', '["http://127.0.0.1:9999/cb"]')`)
      d1Rows(
        `insert into mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at, verified_at)
         select 'vf_grant', id, 'vf_client', '127.0.0.1:9999', 'mcp', '${BASE}/api/mcp', 'vf_at', ${expiry}, 'vf_rt', ${expiry}, 1 from user where email = '${user.email}'`,
      )
    }
    const removeAgent = () => {
      d1Rows(`delete from mcp_oauth_grant where id = 'vf_grant'`)
      d1Rows(`delete from mcp_oauth_client where id = 'vf_client'`)
    }
    const thisBrand = `select b.id from brand b join user u on u.id = b.owner_user_id where u.email = '${user.email}'`

    if (block('Connecting TikTok (fake TikTok server)', ['tiktok', 'publish', 'calendar', 'carousels', 'media-library', 'analytics', 'replies'])) {
      await page.getByRole('button', { name: 'Skip for now' }).waitFor()
      ok('with no account connected yet, the connect step offers Skip for now')

      const tiktok = page.getByRole('region', { name: 'TikTok' })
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
      expectEqual('posting only asks TikTok for posting and the basic profile, nothing to read videos', tiktokScope, 'user.info.basic,video.publish')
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
          scopes: 'user.info.basic user.info.profile user.info.stats video.list video.publish',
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
      const cover = r2Object(String(key))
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
    }

    // The carousel picker lists the Meta accounts too, so the carousel features need this block.
    if (block('Connecting Instagram and Facebook Pages (fake Meta server)', ['meta', 'publish', 'calendar', 'analytics', 'replies', 'carousels', 'media-library'])) {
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
        JSON.stringify({ posts: 30, covers: 30, snapshots: 30, views: 50_850, kinds: 'carousel:feed,image:feed,video:reel' }),
      )
      expectEqual(
        'the second shared Instagram account is imported too',
        JSON.stringify(await metaImport('17841400123456790')),
        JSON.stringify({ posts: 3, covers: 3, snapshots: 3, views: 630, kinds: 'carousel:feed,image:feed,video:reel' }),
      )
      expectEqual(
        'connecting a Page imports its posts with their media types, and covers where the post has a picture',
        JSON.stringify(await metaImport('61550000000001')),
        JSON.stringify({ posts: 4, covers: 2, snapshots: 4, views: null, kinds: 'carousel:-,image:-,link:-,text:-' }),
      )

      await page.getByRole('button', { name: 'Continue' }).click()
      await page.waitForURL(`${BASE}/onboarding/agent`)
      const proceed = page.getByRole('button', { name: 'Continue' })
      await page.getByText('Waiting for your agent to connect…').waitFor()
      await shots(page, 'onboarding-agent')
      expectEqual('the agent step holds Continue back until an agent connects', await proceed.isDisabled(), true)
      expectEqual('no page of the app opens before that, and the connect step is not shown again', await landedOn(page, '/accounts'), '/onboarding/agent')
      expectEqual('the agent step stays open to come back to', await landedOn(page, '/onboarding/agent'), '/onboarding/agent')
      expectEqual('the first-session prompt waits for an agent', await landedOn(page, '/onboarding/start'), '/onboarding/agent')
      await page.goto(`${BASE}/onboarding/agent`)
      await hydrated(page, 'pre + div button')
      await page.getByRole('button', { name: 'Show all' }).click()
      await page.getByText('4. Call verify_connection.').waitFor()
      expectEqual('one prompt for every agent, with the address of the server and no app to pick', [(await page.locator('pre').textContent())!.includes(`${BASE}/api/mcp`), await page.getByRole('tab').count()].join(), 'true,0')
      await shots(page, 'onboarding-agent-prompt')
      const callTool = await signInAgent(page, BASE, 'codex-mcp-client')
      await page.getByText('Signed in. Waiting for your agent to run the connection check…').waitFor({ timeout: 10_000 })
      expectEqual('a sign-in alone does not open the app', await proceed.isDisabled(), true)
      await shots(page, 'onboarding-agent-signed-in')
      await callTool('verify_connection')
      await page.getByText('glendy is connected').waitFor({ timeout: 10_000 })
      await shots(page, 'onboarding-agent-connected')
      ok('the agent calls verify_connection, and the step shows it connected without a reload')
      await proceed.click()
      await page.waitForURL(`${BASE}/onboarding/start`)
      await page.getByRole('heading', { name: 'New to glendy?' }).waitFor()
      await page.getByText("I'm new to glendy.").waitFor()
      await shots(page, 'onboarding-start')
      expectEqual('the app stays closed until Continue on the first-session prompt', await landedOn(page, '/accounts'), '/onboarding/start')
      expectEqual('the first-session prompt opens once an agent is connected', await landedOn(page, '/onboarding/start'), '/onboarding/start')
      await hydrated(page, 'pre + div button')
      await proceed.click()
      await page.waitForURL(`${BASE}/mcp`)
      await page.getByRole('heading', { name: 'New to glendy?' }).waitFor()
      d1Rows(`delete from mcp_oauth_grant where user_id = (select id from user where email = '${user.email}')`)
      await page.reload()
      await hydrated(page, 'main button')
      await page.getByRole('heading', { name: 'MCP' }).waitFor()
      await shots(page, 'mcp-after-onboarding')
      // An agent connects while the page waits: the first-session prompt shows up.
      await page.getByText('Waiting for your agent to connect…').waitFor()
      addAgent()
      await page.getByRole('heading', { name: 'New to glendy?' }).waitFor({ timeout: 10_000 })
      await page.getByText("I'm new to glendy.").waitFor()
      await page.locator('li').filter({ hasText: 'claude-code' }).waitFor()
      await shots(page, 'mcp-agent-connected')
      ok('/mcp waits for the connection, then shows the first-session prompt, and the agent in Connected agents')
      // Leave no grant behind for the hand-off checks later on.
      removeAgent()
      await page.goto(`${BASE}/accounts`)
      await page.getByRole('heading', { level: 1, name: 'Accounts' }).waitFor()
      await page.locator('main').getByText(`${user.name} Studio`).waitFor()
      await shots(page, 'analytics')
      ok('finishing onboarding lands on /mcp, and /accounts shows the brand')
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
      const avatars = await page.locator('main [aria-label="Filter by account"] img').evaluateAll((imgs) =>
        imgs.map((img) => ({ src: img.getAttribute('src') ?? '', ok: (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0 })),
      )
      const avatarStatuses = await Promise.all(avatars.map(({ src }) => page.request.get(`${BASE}${src}`).then((r) => r.status())))
      const avatarKeys = d1Rows(`select avatar_key as key from social_account where avatar_key is not null`)
      expectEqual(
        'every connected TikTok, Instagram and Facebook account has its avatar stored in R2 and rendered from /api/accounts/*/avatar',
        avatars.length === 5 &&
          avatarKeys.length === 5 &&
          avatarKeys.every((row) => r2Object(String(row.key)).equals(FAKE_COVER)) &&
          avatars.every((a) => /^\/api\/accounts\/[^/]+\/avatar\?v=\d+$/.test(a.src) && a.ok) &&
          avatarStatuses.every((s) => s === 200),
        true,
      )
      expectEqual(
        'an account avatar is not served without a session',
        (await fetch(`${BASE}${avatars[0].src}`)).status,
        404,
      )

      const convertState = (region: string) =>
        page.getByRole('region', { name: region }).locator('li').evaluateAll((cards) =>
          cards.map((li) => {
            const button = li.querySelector('button')
            if (!button) return li.querySelector('a [role="img"]')?.getAttribute('aria-label')
            const reason = button.getAttribute('aria-describedby')
            return `${button.textContent}${button.disabled ? ' (disabled)' : ''}${reason ? `: ${document.getElementById(reason)?.textContent}` : ''}`
          }),
        )
      expectEqual(
        'a video post card on /accounts offers Convert to carousel',
        (await convertState('TikTok @dana.kim'))[0],
        'Convert to carousel',
      )
      expectEqual(
        'carousel and photo posts on /accounts show their icon and no Convert; a text post shows it disabled with a short reason',
        [...new Set(await convertState("Facebook Dana's Bakery"))].sort().join(' | '),
        'Carousel | Convert to carousel (disabled): No video to convert | Photo',
      )
      await hydrated(page, 'main li button')
      await page.getByRole('region', { name: 'TikTok @dana.kim' }).getByRole('button', { name: 'Convert to carousel' }).first().click()
      const askToConnect = page.getByRole('dialog').getByText(/^Connect \S+ to your AI app to get the prompt$/)
      await askToConnect.waitFor({ timeout: 10_000 })
      ok("a post card's Convert on /accounts opens the hand-off sheet, which asks to connect an agent first while none is")
      await page.keyboard.press('Escape')
      await askToConnect.waitFor({ state: 'detached' })

      if (wants('analytics')) {
        section('Refreshing posts: the Refresh posts button and the 3x/day cron (fake TikTok and Meta servers)')
        // A handle, or a Page's name.
        const accountOf = (name: string) => `(select id from social_account where '${name.replace(/'/g, "''")}' in (handle, display_name))`
        const syncedAt = (name: string) => Number(d1Rows(`select last_synced_at as at from social_account where id = ${accountOf(name)}`)[0]?.at)
        const kim = page.getByRole('region', { name: 'TikTok @dana.kim' })
        const newestCaption = () => kim.locator('li').first().locator('p').first().textContent()
        const hourAgo = Date.now() - 3_600_000
        // The ledger (account_sync) decides what is due, so an account goes stale by backdating its sync rows.
        const makeStale = (name: string) =>
          d1Rows(`update account_sync set started_at = ${hourAgo}, finished_at = ${hourAgo} where social_account_id = ${accountOf(name)}`)
        const syncRows = (name: string, where: string) =>
          Number(d1Rows(`select count(*) as n from account_sync where social_account_id = ${accountOf(name)} and ${where}`)[0]?.n)
        // As if @dana.kim posted after its last sync, an hour ago: its newest video isn't in glendy yet.
        d1Rows(`delete from post where social_account_id = ${accountOf('dana.kim')} and platform_post_id = 'dana.kim-video-0'`)
        // @dana.studio is stale too, so a refresh that ignored the filter would sync it.
        for (const name of ['dana.kim', 'dana.studio']) {
          makeStale(name)
          d1Rows(`update social_account set last_synced_at = ${hourAgo} where id = ${accountOf(name)}`)
        }
        await page.reload()
        expectEqual('before a refresh, /accounts lacks the TikTok video posted since the last sync', await newestCaption(), 'Video 1 #fake')
        const studioBefore = syncedAt('dana.studio')

        await hydrated(page, 'button[aria-pressed]')
        // First, before anything gives @dana.cooks a sync in this 5-minute window: a sync that fails (its sealed token
        // can't be opened) says so at once, not after the 90 s poll.
        const cooksToken = `connection_id in (select id from social_connection where social_account_id = ${accountOf('dana.cooks')})`
        const sealed = d1Rows(`select access_token as token from connection_token where ${cooksToken}`)[0]?.token as string
        d1Rows(`update connection_token set access_token = 'not-a-sealed-token' where ${cooksToken}`)
        makeStale('dana.cooks')
        await page.getByRole('group', { name: 'Filter by account' }).getByRole('button', { name: '@dana.cooks' }).click()
        await page.locator('button[aria-pressed="true"]', { hasText: '@dana.cooks' }).waitFor()
        const startedAt = Date.now()
        await page.getByRole('button', { name: 'Refresh posts' }).click()
        await page.getByRole('status').filter({ hasText: "Couldn't refresh. Try again in a minute." }).waitFor({ timeout: 30_000 })
        expectEqual('a sync that fails shows Couldn’t refresh well before the 90 s poll ends', Date.now() - startedAt < 30_000, true)
        await shots(page, 'posts-refresh-failed')
        expectEqual(
          'the failed sync is in the ledger as a refresh row, failed, with an error code',
          JSON.stringify(d1Rows(`select trigger, status, error is not null as hasError from account_sync where social_account_id = ${accountOf('dana.cooks')} and trigger = 'refresh'`)),
          JSON.stringify([{ trigger: 'refresh', status: 'failed', hasError: 1 }]),
        )
        d1Rows(`update connection_token set access_token = '${sealed}' where ${cooksToken}`)
        await page.getByRole('group', { name: 'Filter by account' }).getByRole('button', { name: /^All/ }).click()

        const kimFilter = page.getByRole('group', { name: 'Filter by account' }).getByRole('button', { name: '@dana.kim' })
        await kimFilter.click()
        await page.locator('button[aria-pressed="true"]', { hasText: '@dana.kim' }).waitFor()
        await page.getByRole('button', { name: 'Refresh posts' }).click()
        await page.getByRole('button', { name: 'Syncing…' }).waitFor({ timeout: 5_000 })
        await shots(page, 'posts-refresh-syncing')
        await page.getByRole('button', { name: 'Refresh posts' }).waitFor({ timeout: 90_000 })
        expectEqual(
          'Refresh posts syncs the filtered account and shows its new video without a reload',
          JSON.stringify([await newestCaption(), syncedAt('dana.kim') > hourAgo, syncedAt('dana.studio') === studioBefore]),
          JSON.stringify(['Video 0 #fake', true, true]),
        )
        await page.getByRole('status').filter({ hasText: /^Updated / }).waitFor()
        expectEqual('the button sync is a complete refresh row in the ledger', syncRows('dana.kim', `trigger = 'refresh' and status = 'complete'`), 1)
        await shots(page, 'posts-refreshed')

        const kimSynced = syncedAt('dana.kim')
        await page.getByRole('button', { name: 'Refresh posts' }).click()
        await page.getByRole('button', { name: 'Refresh posts' }).waitFor({ timeout: 10_000 })
        expectEqual(
          'a second Refresh within 5 minutes starts no new sync',
          JSON.stringify([syncedAt('dana.kim'), syncRows('dana.kim', `trigger = 'refresh'`)]),
          JSON.stringify([kimSynced, 1]),
        )

        // A post stored before sync read totals: its newest snapshot holds Instagram's own counts.
        const studioPost = `(select id from post where platform_post_id = '17841400123456789000')`
        const studioRows = () => JSON.stringify(d1Rows(`select id, (select count(*) from post where social_account_id = ${accountOf('dana.studio')}) as posts from post where id = ${studioPost}`))
        const studioCard = () => page.getByRole('region', { name: 'Instagram @dana.studio' }).locator('li').first().locator('dl').innerText().then((t) => t.split(/\s+/).join(' '))
        d1Rows(`update post_metric_snapshot set view_count = 100, like_count = 10, comment_count = 1 where post_id = ${studioPost}`)
        makeStale('dana.studio')
        const stored = studioRows()
        await page.reload()
        await hydrated(page, 'button[aria-pressed]')
        await page.getByRole('group', { name: 'Filter by account' }).getByRole('button', { name: '@dana.studio' }).click()
        const before = await studioCard()
        await shots(page, 'posts-metrics-before-refresh')
        await page.getByRole('button', { name: 'Refresh posts' }).click()
        await page.getByRole('button', { name: 'Syncing…' }).waitFor({ timeout: 5_000 })
        await page.getByRole('button', { name: 'Refresh posts' }).waitFor({ timeout: 90_000 })
        expectEqual(
          'Refresh posts updates the metrics of an Instagram reel already stored, Facebook plays included, on the same row',
          JSON.stringify([before, await studioCard(), studioRows() === stored]),
          JSON.stringify(['views 100 likes 10 comments 1 shares 2', 'views 130 likes 11 comments 2 shares 2', true]),
        )
        expectEqual(
          "D1 keeps the reel's Instagram counts and Facebook views beside the totals, and no Facebook views for a post that isn't there",
          JSON.stringify(['000', '001'].map((n) => d1Rows(
            `select view_count as total, instagram_view_count as ig, instagram_like_count as likes, instagram_comment_count as comments, facebook_view_count as fb
             from post_metric_snapshot where post_id = (select id from post where platform_post_id = '17841400123456789${n}') order by captured_at desc limit 1`,
          )[0])),
          JSON.stringify([{ total: 130, ig: 100, likes: 10, comments: 1, fb: 30 }, { total: 200, ig: 200, likes: 20, comments: 2, fb: null }]),
        )
        await shots(page, 'posts-metrics-after-refresh')
        await page.getByRole('group', { name: 'Filter by account' }).getByRole('button', { name: /^All/ }).click()

        // The 3x/day cron re-syncs every account the brand can view that wasn't synced in the last 5 minutes: @dana.kim was.
        // @dana.cooks has a failed row within 5 minutes, so the cron leaves it alone and reports it failed.
        const stale = ['dana.studio', 'dana.makes', "Dana's Bakery"]
        for (const name of stale) makeStale(name)
        const cron = await fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent('0 13,18,23 * * *')}`).then((r) => r.status)
        await until('the cron to re-sync every stale account', () => (stale.every((name) => syncRows(name, `trigger = 'cron' and status = 'complete'`) === 1) ? true : null), 90_000)
        expectEqual(
          'the 3x/day cron re-syncs every stale Instagram and Facebook account and skips a TikTok one synced minutes ago',
          JSON.stringify([cron, syncedAt('dana.kim')]),
          JSON.stringify([200, kimSynced]),
        )
        expectEqual(
          'the cron leaves the recently failed @dana.cooks and the recent @dana.kim without a cron row',
          JSON.stringify([syncRows('dana.cooks', `trigger = 'cron'`), syncRows('dana.kim', `trigger = 'cron'`)]),
          JSON.stringify([0, 0]),
        )
      }
    }

    if (new URL(page.url()).pathname === '/onboarding/connect') {
      // The Meta block finishes onboarding; when --features skips it, finish here.
      await page.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click()
      await finishWithAgent(page, BASE)
      d1Rows(`delete from mcp_oauth_grant where user_id = (select id from user where email = '${user.email}')`)
      await page.goto(`${BASE}/accounts`)
    }

    if (block('Publishing: the composer (fake TikTok and Meta servers)', ['publish', 'calendar'])) {
      if (wants('calendar')) await verifyCalendarEmpty(page, BASE)
      const { videoId } = await verifyComposer({ page, base: BASE, thisBrand, png: await samplePng(page), video: await sampleVideo(page), longVideo })
      section('Posting a carousel to Instagram (fake Meta server)')
      // Until the carousel editor posts, a headless client calls the operations: the client build of the publish
      // server functions calls the Worker over RPC. The brand's three newest photos, posted out of upload order.
      const publishFn = <T>(name: string, data: unknown) =>
        page.evaluate(async ([fn, input]) => {
          const path = '/src/server/publish/functions.ts'
          const fns = (await import(/* @vite-ignore */ path)) as Record<string, (arg: { data: unknown }) => Promise<unknown>>
          return fns[fn]({ data: input })
        }, [name, data] as const) as Promise<T>
      type Posted = { ok: true; results: ({ ok: true; job: { mediaKind: string; mediaCount: number } } | { ok: false; error: string })[] } | { ok: false; error: string }
      const newest = d1Rows(`select m.id from media m where m.brand_id in (${thisBrand}) and m.kind = 'image' and m.file_name not like '%cover%' order by m.created_at desc, m.rowid desc limit 3`).map((r) => String(r.id))
      const slides = [newest[1], newest[0], newest[2]]
      const [{ id: brandId }] = d1Rows(thisBrand)
      const [{ id: studioId }] = d1Rows(`select a.id from social_account a where a.platform = 'instagram' and a.platform_account_id = '17841400123456789'`)
      const [{ id: bakeryId }] = d1Rows(`select a.id from social_account a where a.platform = 'facebook'`)
      const carouselRequest = (accountId: unknown) => {
        const jobId = crypto.randomUUID()
        return { jobId, request: { postId: crypto.randomUUID(), brandId, mediaIds: slides, caption: 'Carousel from Glendy', targets: [{ accountId, jobId, settings: {} }] } }
      }
      const refused = carouselRequest(bakeryId).request
      expectEqual(
        'a Facebook post of more than one file takes photos only, so a photo and a video are refused and no post or job is made',
        JSON.stringify([
          await publishFn('publishPost', { ...refused, mediaIds: [slides[0], videoId] }),
          d1Rows(`select (select count(*) from publish_job where caption = 'Carousel from Glendy') + (select count(*) from publish_post where id = '${refused.postId}') as n`)[0].n,
        ]),
        JSON.stringify([{ ok: true, postId: refused.postId, results: [{ accountId: bakeryId, ok: false, error: 'unsupported_media' }], first: false }, 0]),
      )
      const carouselJob = carouselRequest(studioId)
      const queued = await publishFn<Posted>('publishPost', carouselJob.request)
      const queuedJob = queued.ok ? queued.results[0] : queued
      expectEqual('Instagram takes three photos as one job', JSON.stringify(queuedJob.ok && [queuedJob.job.mediaKind, queuedJob.job.mediaCount]), JSON.stringify(['image', 3]))
      await until('the carousel job to publish', () => (d1Rows(`select status from publish_job where id = '${carouselJob.jobId}'`)[0]?.status === 'published' ? true : null), 60_000)
      const carousel = FAKE_META_POSTS.at(-1)!
      expectEqual(
        'D1 keeps the carousel photos in the order asked for',
        JSON.stringify(d1Rows(`select ordinal, media_id as id from publish_job_media where job_id = '${carouselJob.jobId}' order by ordinal`)),
        JSON.stringify(slides.map((id, ordinal) => ({ ordinal, id }))),
      )
      expectEqual(
        'the carousel job ends published with its Instagram permalink',
        JSON.stringify(d1Rows(`select status, permalink, platform_post_id as postId from publish_job where id = '${carouselJob.jobId}'`)[0]),
        JSON.stringify({ status: 'published', permalink: carousel.permalink, postId: carousel.id }),
      )
      expectEqual(
        'Instagram fetched each slide from its signed Glendy URL, in order, and published them as one carousel',
        JSON.stringify({
          kind: carousel.kind,
          account: carousel.accountId,
          caption: carousel.caption,
          paths: carousel.items?.map((i) => new URL(i.url).pathname),
          signed: carousel.items?.every((i) => new URL(i.url).searchParams.has('sig')),
          jpeg: carousel.items?.map((i) => i.bytes.subarray(0, 2).toString('hex')),
        }),
        JSON.stringify({
          kind: 'instagram_carousel',
          account: '17841400123456789',
          caption: 'Carousel from Glendy',
          paths: slides.map((id) => `/api/media/${id}/file`),
          signed: true,
          jpeg: ['ffd8', 'ffd8', 'ffd8'],
        }),
      )
      const carousels = () => FAKE_META_POSTS.filter((p) => p.kind === 'instagram_carousel').length
      const carouselsBefore = carousels()
      expectEqual('posting the same job again is the same job, not a second carousel', JSON.stringify((await publishFn<Posted>('publishPost', carouselJob.request)).ok) + (carousels() - carouselsBefore), 'true0')
      // A headless client reads the post back over the GET API routes, with the session cookie.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the API's JSON, checked field by field below
      const getJson = (path: string) => page.evaluate((url) => fetch(url).then(async (r) => ({ status: r.status, body: (await r.json()) as any })), path)
      const readBack = await getJson(`/api/publish-posts/${carouselJob.request.postId}`)
      if (process.env.VERIFY_SHOTS) writeFileSync(join(process.env.VERIFY_SHOTS, 'publish-post.json'), JSON.stringify(readBack, null, 2))
      expectEqual(
        'GET /api/publish-posts/:postId reads the post: published to Instagram as a carousel, its three photos in order',
        JSON.stringify({
          status: readBack.status,
          post: readBack.body.post.status,
          source: readBack.body.post.source,
          accounts: readBack.body.post.accounts.map((a: { platform: string; format: string; status: string; permalink: string }) => [a.platform, a.format, a.status, a.permalink]),
          media: readBack.body.post.media.map((m: { id: string }) => m.id),
        }),
        JSON.stringify({ status: 200, post: 'published', source: 'upload', accounts: [['instagram', 'carousel', 'published', carousel.permalink]], media: slides }),
      )
      const listed = await getJson(`/api/brands/${brandId}/publish-posts?source=upload&status=published&limit=50`)
      if (process.env.VERIFY_SHOTS) writeFileSync(join(process.env.VERIFY_SHOTS, 'publish-posts.json'), JSON.stringify(listed, null, 2))
      expectEqual(
        'GET /api/brands/:brandId/publish-posts lists it among the published uploads',
        JSON.stringify([listed.status, listed.body.posts.some((p: { id: string }) => p.id === carouselJob.request.postId)]),
        JSON.stringify([200, true]),
      )
      section('Scheduling: a due post publishes on the cron sweep (fake Meta server)')
      const later = carouselRequest(studioId)
      const sweep = () => fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent('*/5 * * * *')}`).then((r) => r.status)
      const laterStatus = () => d1Rows(`select status from publish_job where id = '${later.jobId}'`)[0]?.status
      const scheduled = await publishFn<Posted>('publishPost', { ...later.request, scheduledAt: new Date(Date.now() + 40 * 86_400_000) })
      expectEqual('a post scheduled 40 days out waits as scheduled through a cron sweep', JSON.stringify([scheduled.ok, await sweep(), laterStatus()]), JSON.stringify([true, 200, 'scheduled']))
      await page.goto(`${BASE}/calendar?view=list&statuses=${encodeURIComponent('["scheduled"]')}`)
      await page.getByRole('main').getByRole('listitem').filter({ hasText: 'Carousel from Glendy' }).getByRole('button').click()
      const scheduledSheet = page.getByRole('dialog')
      await scheduledSheet.getByRole('button', { name: 'Cancel post' }).waitFor()
      expectEqual(
        "a scheduled Instagram carousel's sheet says it goes out without music, while it can still be cancelled",
        await scheduledSheet.getByRole('note').getByText('Posting to Instagram without music').count(),
        1,
      )
      await page.waitForTimeout(400) // the sheet slides in
      await shots(page, 'calendar-scheduled-notice')
      await scheduledSheet.getByRole('button', { name: 'Close' }).click()
      const sweptBefore = carousels()
      d1Rows(`update publish_post set scheduled_at = ${Date.now() - 60_000} where id = '${later.request.postId}'`)
      await sweep()
      await until('the due job to publish', () => (laterStatus() === 'published' ? true : null), 60_000)
      expectEqual('marked due, the next cron sweep publishes it once to Instagram', carousels() - sweptBefore, 1)
      await sweep()
      expectEqual('another sweep leaves the published job alone', JSON.stringify([laterStatus(), carousels() - sweptBefore]), JSON.stringify(['published', 1]))
      const unsigned = await statusAndLocation(`/api/media/${videoId}/file?expires=${Math.floor(Date.now() / 1000) + 600}&sig=AAAA`)
      expectEqual('a media URL without a valid signature is a 404', unsigned.status, 404)
      const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ')
      const part = (headers: Record<string, string>) =>
        statusAndLocation(`/api/media/${videoId}/parts/1`, { method: 'PUT', body: 'x', headers }).then((r) => r.status)
      expectEqual(
        'an upload part from another site, of unknown origin, or without a session, is refused',
        `${await part({ cookie, 'sec-fetch-site': 'cross-site' })} ${await part({ cookie })} ${await part({ 'sec-fetch-site': 'same-origin' })}`,
        '403 403 401',
      )
      if (block('Content calendar', ['calendar'])) {
        const [{ id: danaKimId }] = d1Rows(`select id from social_account where platform = 'tiktok' and handle = 'dana.kim'`)
        await verifyCalendar({ page, base: BASE, brandId, studioId, danaKimId, slides, publishFn })
      }
    }

    if (block('Video to carousel (fake Apify server)', ['carousels', 'media-library'])) {
      await page.getByRole('navigation', { name: 'App' }).getByRole('link', { name: 'Carousels' }).click()
      await page.waitForURL(`${BASE}/carousels`)
      await page.getByRole('heading', { name: 'Build from scratch or convert a video' }).waitFor()
      ok('Carousels in the sidebar opens /carousels, which starts empty with the mascot')
      await shots(page, 'carousels-empty')
      await page.getByRole('link', { name: 'Convert a video' }).first().click()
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
      expectEqual('picking a video enables Convert', await convert.isEnabled(), true)
      await page.reload()
      await hydrated(page, 'main [role=group] button')
      await page.getByRole('complementary', { name: 'Selected video' }).getByText(picked.handle).first().waitFor()
      ok('the pick lives in ?post=, so a reload keeps it')
      await shots(page, 'picker-video')

      // A verify run stopped midway leaves its conversion of this hub post and the files, which would skip the download.
      const pickedPost = new URL(page.url()).searchParams.get('post')!
      d1Rows(`delete from video_conversion where post_id = '${pickedPost}'`)
      d1Rows(`delete from post_asset where post_id = '${pickedPost}'`)
      if (LIVE_APIFY_URL) d1Rows(`update post set permalink = '${LIVE_APIFY_URL}', duration_ms = null where id = '${pickedPost}'`)
      const agent = await signInAgent(page, BASE)
      await agent('verify_connection')
      await convert.click()
      const handoff = page.locator('dialog').filter({ has: page.locator('pre') })
      const stylePick = handoff.getByRole('combobox', { name: /^Style/ })
      const pickedLabel = async () => (await stylePick.innerText()).trim()
      const styleList = page.getByRole('listbox', { name: 'Style' })
      await stylePick.waitFor()
      const firstStyle = await until('the styles to be read', async () => ((await pickedLabel()) === 'Pick a style' ? null : pickedLabel()), 5_000)
      await handoff.getByText(`in my style “${firstStyle}”`).waitFor()
      ok("Convert opens the hand-off sheet with the brand's first style picked and named in the prompt")
      await stylePick.focus()
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('End')
      expectEqual(
        'the Style picker opens from the keyboard, and End reaches New style…',
        (await page.locator(`[id="${await stylePick.getAttribute('aria-activedescendant')}"]`).textContent())?.endsWith('New style…'),
        true,
      )
      await page.keyboard.press('Escape')
      await styleList.waitFor({ state: 'detached' })
      await stylePick.click()
      await styleList.getByRole('option', { name: 'New style…' }).click()
      const newStyle = page.getByRole('dialog', { name: 'New style' })
      expectEqual(
        'New style opens the full style editor in a dialog, with nothing to use until something is added',
        await newStyle.getByRole('button', { name: 'Add something to use this style' }).isDisabled(),
        true,
      )
      await newStyle.getByLabel('Style name').fill('Verify voice')
      await newStyle.getByRole('textbox', { name: 'Instructions' }).fill(STYLE_MARKER)
      await newStyle.getByLabel('Choose files').setInputFiles({ name: 'reference.png', mimeType: 'image/png', buffer: await samplePng(page) })
      await newStyle.getByRole('button', { name: 'Use this style' }).click()
      await newStyle.waitFor({ state: 'detached' })
      expectEqual('Use this style closes the dialog with the new style picked', await until('the new style to be picked', async () => ((await pickedLabel()) === 'Verify voice' ? true : null), 5_000), true)
      expectEqual('the dialog saved the style before handing it back', d1Rows(`select title from carousel_style where instructions = '${STYLE_MARKER}'`)[0]?.title, 'Verify voice')
      await shots(page, 'convert-style-picked')

      // The eye on a style's row opens a quick look without leaving the page, then every detail, its written guide included.
      const stylePreview = page.getByRole('dialog', { name: 'Verify voice' })
      await stylePick.click()
      await styleList.getByRole('option', { name: /^None/ }).click()
      await styleList.waitFor({ state: 'detached' })
      await stylePick.click()
      await styleList.getByRole('button', { name: 'Preview Verify voice' }).click()
      const toDetails = stylePreview.getByRole('button', { name: 'View all details' })
      await toDetails.waitFor()
      expectEqual(
        'the eye opens a quick look at the style: its guide, a stack of its slides, and Use this style since None is picked',
        `${await styleList.isVisible()} | ${await stylePreview.getByText(STYLE_MARKER).isVisible()} | ${await stylePreview.getByRole('button', { name: /Style slides · 1\. Showing slide 1 of 1/ }).count()} | ${await stylePreview.getByRole('button', { name: 'Use this style' }).isVisible()}`,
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
      await stylePreview.getByRole('button', { name: 'Back to quick look' }).click()
      await toDetails.waitFor()
      ok('Back returns to the quick look')
      await stylePreview.getByRole('button', { name: 'Use this style' }).click()
      await stylePreview.waitFor({ state: 'detached' })
      // Known bug: the sheet closes with the preview, because React passes a dialog's close event on to the dialog around it.
      const reopenOnStyle = async () => {
        await stylePick.waitFor({ state: 'detached' })
        await convert.click()
        await stylePick.click()
        await styleList.getByRole('option', { name: /^Verify voice/ }).click()
        await styleList.waitFor({ state: 'detached' })
      }
      await reopenOnStyle()
      expectEqual('a click on a style in the list picks it', await pickedLabel(), 'Verify voice')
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
      await reopenOnStyle()
      const callIn = async () => {
        await handoff.getByRole('button', { name: 'Show all' }).click()
        return JSON.parse(/convert_post (\{.*?\})/.exec((await handoff.locator('pre').textContent())!)?.[1] ?? 'null') as { brandId: string; postId: string; requestId: string }
      }
      await handoff.getByText('in my style “Verify voice”').waitFor()
      const asked = await callIn()
      expectEqual(
        "the sheet's prompt is for the creator's own agent, for this post in the picked style, and nothing has started",
        `${asked.postId === pickedPost} ${d1Rows(`select count(*) as n from video_conversion where post_id = '${pickedPost}'`)[0].n}`,
        'true 0',
      )
      await shots(page, 'convert-handoff')
      await page.keyboard.press('Escape')
      const board = await agent('convert_post', asked)
      const [conversionId, carouselId] = [String(board.conversionId), String(board.carouselId)]
      const editorUrl = new RegExp(`^${BASE}/carousels/${conversionId}/[^/?]+$`)
      await page.goto(String(board.url))
      await page.locator('[data-canvas]').waitFor()
      expectEqual("the agent's convert_post makes the board, which opens before its video is ready", `${asked.requestId === carouselId} ${board.videoStatus}`, 'true queued')
      await shots(page, 'editor-blank-board')
      // Storyboards run in the local ffmpeg container and Whisper answers from the fake AI server; a real video
      // (VERIFY_APIFY_URL) takes longer, so allow minutes.
      await page.getByRole('button', { name: 'Original post' }).waitFor({ timeout: LIVE_APIFY_URL ? 900_000 : 180_000 })
      ok('the open board gets the video once it is ready, without a reload')
      await drawSlides(agent, carouselId)
      await page.getByText('Ship small and ship often.').first().waitFor()
      ok("the agent's slides land on the open board without a reload")
      await page.reload()
      section('Carousel editor (on the slides the agent drew)')
      await verifyEditor({ page })
      if (block("Drafts Glendy's removed agent never finished", ['carousels'])) await verifyUnfinishedDrafts({ page, base: BASE, conversionId, carouselId })
      if (block('Photo layers (Uploads seeded in D1 and local R2)', ['carousels', 'media-library'])) await verifyPhotoLayers({ page, base: BASE, conversionId, carouselId })
      if (block('Export and Remove captions (a local Chrome as Browser Run, fake AI server)', ['carousels'])) await verifyExportAndCaptions({ page, base: BASE, conversionId, carouselId })
      if (block('Share: Post to connected accounts (a local Chrome as Browser Run, fake Meta server)', ['carousels'])) await verifySharePost({ page, base: BASE, conversionId, carouselId })
      if (block('Landscape: the 16:9 shape, its copy, preview, export and posts (a local Chrome as Browser Run, fake Meta and TikTok servers)', ['carousels'])) await verifyLandscape({ page, base: BASE, conversionId, carouselId })
      if (block('Share: Save as style, and Add a carousel on the style page (a local Chrome as Browser Run)', ['carousels'])) await verifyShareStyle({ page, base: BASE, conversionId, carouselId })
      if (block('Carousel assets, transcript, list and delete', ['carousels'])) {
        const [converted] = d1Rows(
          `select c.status, p.process_status as postStatus, p.scrape_run_id as runId, p.scrape_cost_usd as cost, a.id as assetId, a.r2_key as key,
           a.size_bytes as size, a.duration_ms as durationMs from video_conversion c join post p on p.id = c.post_id
           join post_asset a on a.post_id = c.post_id and a.role = 'video' where c.id = '${conversionId}'`,
        )
        const videoBytes = LIVE_APIFY_URL ? Number(converted?.size) : statSync('scripts/fixtures/talking.mp4').size
        const durationMs = Number(converted?.durationMs)
        if (LIVE_APIFY_URL) {
          expectEqual('real Apify scraped the post: a video asset with bytes and a length', videoBytes > 0 && durationMs > 0, true)
          ok(`Apify run ${String(converted?.runId)} cost usageTotalUsd ${String(converted?.cost)}`)
        }
        expectEqual(
          'D1 holds the ready conversion, its post processed, and a video asset under the post the size of the downloaded file',
          `${converted?.status} ${converted?.postStatus} ${String(converted?.key).startsWith('posts/')} ${converted?.size}`,
          `ready ready true ${videoBytes}`,
        )
        expectEqual('the video is in the local R2 bucket', r2Object(String(converted.key)).length, videoBytes)
        const assetPath = `/api/conversions/${conversionId}/assets/${String(converted.assetId)}`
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
            'Whisper (the fake AI server) transcribed the fixture: English speech with its words',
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
        const sheetPath = (sheet: number) => `/api/conversions/${conversionId}/storyboards/${sheet}`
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


        d1Rows(`update video_conversion set status = 'failed', error_code = 'post_unavailable' where id = '${conversionId}'`)
        // How many carousels the video has depends on which blocks ran; Try again adds none.
        const carouselCount = () => d1Rows(`select count(*) as n from carousel where conversion_id = '${conversionId}'`)[0]
        const carousels = carouselCount()
        const failedCopy = 'The post looks private or deleted, so the download failed. Make it public, then try again.'
        await page.goto(`${BASE}/carousels`)
        const rows = page.getByRole('main').getByRole('listitem')
        expectEqual(
          'the list shows the conversion with its status and error',
          /Couldn't convert.*The post looks private or deleted/.test((await rows.allTextContents()).join(' | ')),
          true,
        )
        await page.getByRole('link', { name: /Couldn't convert/ }).click()
        await page.waitForURL(`${BASE}/carousels/${conversionId}`)
        await page.getByRole('alert').getByText(failedCopy).waitFor()
        ok('the list opens the failed conversion on its own page, which says what went wrong and what to do')
        await shots(page, 'failed')
        await hydrated(page, 'main button')
        await page.getByRole('button', { name: 'Try again' }).click()
        await page.waitForURL(editorUrl)
        ok("Try again retries the video, and the page opens the video's newest carousel")
        await until('the retried video to be ready', () => (d1Rows(`select status from video_conversion where id = '${conversionId}'`)[0].status === 'ready' ? true : null), LIVE_APIFY_URL ? 900_000 : 180_000)
        expectEqual(
          'Try again retries the same conversion under a new attempt, ends ready, and adds no carousel',
          JSON.stringify([...d1Rows(`select status, attempt, error_code as error from video_conversion where id = '${conversionId}'`), carouselCount()]),
          JSON.stringify([{ status: 'ready', attempt: 2, error: null }, carousels]),
        )
        await page.goto(`${BASE}/carousels`)
        await rows.first().getByText('Ready', { exact: true }).waitFor()
        ok('the list shows the ready conversion')
        await rows.first().locator('[data-layer-box]').first().waitFor({ timeout: 15_000 })
        // Which carousel is newest, and how many there are, depends on the blocks that ran before.
        const [cover] = (JSON.parse(String(d1Rows(`select doc from carousel where conversion_id = '${conversionId}' and doc is not null order by created_at desc limit 1`)[0].doc)) as Doc).slides
        const listed = Number(d1Rows(`select count(*) as n from carousel where conversion_id = '${conversionId}'`)[0].n)
        expectEqual(
          'its cover is the first slide of its newest carousel, drawn from its layers, and its detail line counts the carousels',
          `${await rows.first().locator('[data-layer-box]').count()} ${await rows.first().locator('img[data-slide-photo]').count()} ${(await rows.first().textContent())?.includes(`${listed} carousels`)}`,
          `${cover.layers.length} ${(cover.layers as { type: string }[]).filter((l) => l.type === 'photo').length} true`,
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

        await page.goto(`${BASE}/accounts`)
        await hydrated(page, 'main li button')
        const convertedPost = d1Rows(`select post_id as id from video_conversion where id = '${conversionId}'`)[0].id
        const convertAgain = page.locator('main li').filter({ has: page.locator(`img[src="/api/posts/${convertedPost}/cover"]`) }).getByRole('button', { name: 'Convert to carousel' })
        await convertAgain.click()
        const dialog = page.getByRole('dialog', { name: 'Convert to carousel' })
        const fromVideo = dialog.getByRole('region', { name: 'From this video' })
        await fromVideo.getByRole('link').first().waitFor()
        expectEqual("a converted post's Convert on /accounts lists every carousel made from it", await fromVideo.getByRole('link').count(), Number(carouselCount().n))
        await page.keyboard.press('Escape')
        // By element: a role locator calls the dialog gone once it is hidden, before its close event resets the button.
        await page.locator('dialog', { hasText: 'From this video' }).waitFor({ state: 'detached' })
        expectEqual('Escape closes it and puts focus back on the button', await convertAgain.evaluate((b) => b === document.activeElement), true)
        await convertAgain.click()
        await dialog.getByRole('button', { name: 'Create a new carousel' }).click()
        await handoff.getByRole('button', { name: 'Show all' }).waitFor()
        ok('Create a new carousel opens the hand-off sheet for that video')

        const stranger = await browser.newContext()
        const strangerPage = await stranger.newPage()
        await strangerPage.goto(`${BASE}/signup`)
        await strangerPage.getByLabel('Email').fill(`verify+${run}-other@example.com`)
        await strangerPage.getByLabel('Password').fill(user.password)
        since = serverLog.length
        await submitWhenTurnstileReady(strangerPage, 'Create account')
        await strangerPage.getByLabel('Code').fill(await codeSentTo(() => serverLog, `verify+${run}-other@example.com`, since))
        await strangerPage.getByRole('button', { name: 'Create account' }).click()
        await strangerPage.waitForURL(`${BASE}/onboarding/welcome`)
        expectEqual(
          "another signed-in user, and a request without a session, get 404 for the conversion's video",
          `${(await strangerPage.request.get(BASE + assetPath)).status()} ${(await fetch(BASE + assetPath)).status}`,
          '404 404',
        )
        await stranger.close()

        const held = heldInR2(conversionId)
        // The prepped video's own page (with Delete) shows once it has no carousel, so delete each from the title menu.
        await page.goto(`${BASE}/carousels/${conversionId}`)
        for (let left = Number(carouselCount().n); left > 0; left--) {
          await page.waitForURL(editorUrl)
          const before = page.url()
          await page.locator('[data-canvas]').waitFor()
          await page.getByRole('button', { name: 'Carousel menu' }).click()
          await page.getByRole('menuitem', { name: 'Delete carousel' }).click()
          await page.getByRole('button', { name: 'Yes, delete' }).click()
          await page.waitForURL((url) => url.href !== before)
        }
        await page.getByRole('heading', { name: 'Your video is prepped' }).waitFor()
        ok('deleting the last carousel leaves the prepped video with Make slides and Delete')
        await hydrated(page, 'main button')
        await page.getByRole('button', { name: 'Make slides' }).click()
        await agent('convert_post', await callIn())
        await page.keyboard.press('Escape')
        await page.waitForURL(editorUrl)
        ok('Make slides opens the hand-off again, and closing it opens the board the agent made meanwhile')
        await page.locator('[data-canvas]').waitFor()
        await page.getByRole('button', { name: 'Carousel menu' }).click()
        await page.getByRole('menuitem', { name: 'Delete carousel' }).click()
        await page.getByRole('button', { name: 'Yes, delete' }).click()
        await page.getByRole('heading', { name: 'Your video is prepped' }).waitFor()
        await hydrated(page, 'main button')
        await page.getByRole('button', { name: 'Delete', exact: true }).click()
        await page.getByRole('button', { name: 'Yes, delete' }).click()
        await page.waitForURL(`${BASE}/carousels`)
        await page.getByRole('heading', { name: 'Build from scratch or convert a video' }).waitFor()
        expectEqual(
          'Delete asks first, removes the conversion, and returns to the empty list',
          d1Rows(`select count(*) as n from video_conversion where id = '${conversionId}'`)[0].n,
          0,
        )
        verifyR2Cleared(held)

        await page.getByRole('navigation', { name: 'App' }).getByRole('link', { name: 'Accounts' }).click()
        await page.waitForURL(`${BASE}/accounts`)
      }
    }

    // After the carousel journey, which starts on an empty Carousels page and ends by deleting every carousel.
    if (block('Uploads page: upload, naming, rename, download and the tray (fake AI server)', ['media-library'])) await verifyUploadsPage({ page, base: BASE, brandSql: thisBrand })

    if (block('Managing connected accounts on /accounts', ['analytics'])) {
      // The blocks before it may be skipped (--features), so start from /accounts.
      await page.goto(`${BASE}/accounts`)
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
      await other.goto(`${BASE}/accounts`)
      await openSheet(other)
      await row(other, '@dana.cooks').getByRole('button', { name: 'Disconnect' }).click()
      await row(other, '@dana.cooks').getByText(/glendy stops syncing it and its posts leave your Accounts page/i).waitFor()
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
      await page.waitForURL((url) => url.origin === BASE && url.pathname === '/accounts')
      await sheet(page).getByText('@dana.studio is connected.').waitFor()
      ok('reconnecting returns to /accounts with the sheet open on the result')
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
        JSON.stringify(['/accounts', JSON.stringify([{ keepsPublishScope: 1, features: 'view' }])]),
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
      ok('with View posts switched off, the Accounts page locks the account and says what to allow')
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
      await page.goto(`${BASE}/accounts`)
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
      await page.waitForURL(`${BASE}/accounts`)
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
      addAgent()
      expectEqual('finished user with an agent is sent from /onboarding to /accounts', await landedOn(page, '/onboarding'), '/accounts')
      expectEqual('finished user never sees the welcome story', await landedOn(page, '/onboarding/welcome'), '/accounts')
      expectEqual('finished user with an agent is sent from /signup to /accounts', await landedOn(page, '/signup'), '/accounts')
      removeAgent()
      await page.goto(`${BASE}/accounts`)

      section('App sidebar')
      const nav = page.getByRole('navigation', { name: 'App' })
      expectEqual(
        'the sidebar marks Accounts active and links to the content calendar first, then Carousels, Styles, Uploads, Team, MCP and Auto replies (the flag is on)',
        await nav.locator('li > *').evaluateAll((items) =>
          items
            .map((el) =>
              el.tagName === 'A' ? `${el.getAttribute('href')} ${el.getAttribute('aria-current') ?? 'idle'}` : `${el.textContent} locked`,
            )
            .join(', '),
        ),
        '/calendar idle, /accounts page, /carousels idle, /styles idle, /uploads idle, /team idle, /mcp idle, /replies idle',
      )
      expectEqual('an old link to /brand, which was removed, lands on /accounts', await landedOn(page, '/brand'), '/accounts')
      await page.goto(`${BASE}/posts?platform=tiktok&error=denied`)
      await page.locator('dialog:modal').waitFor()
      expectEqual('an old link to /posts lands on /accounts and keeps its connect result', page.url(), `${BASE}/accounts?platform=tiktok&error=denied`)
      await page.goto(`${BASE}/accounts`)
      expectEqual('with no support address set, /support is not found', (await page.request.get(`${BASE}/support`)).status(), 404)
      // A click on server-rendered markup before hydration can be lost.
      await hydrated(page, ACCOUNT)
      await page.locator(ACCOUNT).click()
      await page.getByRole('complementary').getByText(user.email).waitFor()
      await page.keyboard.press('Escape')
      ok("the sidebar's account menu shows the signed-in account")
      await nav.getByRole('link', { name: 'Auto replies' }).click()
      await page.getByRole('heading', { name: 'Auto replies', level: 1 }).waitFor()
      expectEqual('Auto replies opens /replies', new URL(page.url()).pathname, '/replies')
      await page.goto(`${BASE}/accounts`)
      await page.setViewportSize({ width: 390, height: 844 })
      await nav.getByRole('link', { name: 'Accounts' }).waitFor()
      expectEqual(
        'on a phone the top bar spans the width, the nav sits on its own row below the account button, and nothing scrolls sideways',
        await page.evaluate(() => {
          const bar = document.querySelector('aside')!.getBoundingClientRect()
          const account = document.querySelector('aside > nav ~ * button[aria-haspopup=menu]')!.getBoundingClientRect()
          const nav = document.querySelector('nav[aria-label=App]')!.getBoundingClientRect()
          return `${bar.top === 0 && bar.width === innerWidth} ${account.bottom <= nav.top && nav.bottom <= bar.bottom} ${document.documentElement.scrollWidth <= innerWidth}`
        }),
        'true true true',
      )
      await page.setViewportSize({ width: 1280, height: 720 })
    }

    // Leaves no channel connected, so the account counts of the blocks after it don't change.
    if (block('YouTube: connect a channel, its videos on /accounts, post a Short, disconnect (fake YouTube server)', ['youtube'])) {
      await page.goto(`${BASE}/accounts`)
      const youtube = sheet(page).getByRole('region', { name: 'YouTube accounts' })
      let consent = new URLSearchParams()
      async function connectYoutube(button: string, untick?: string) {
        if (!(await sheet(page).isVisible())) await openSheet(page)
        await startPicked(youtube, '+ Add a YouTube channel', 'YouTube')
        await page.waitForURL((url) => url.port === String(FAKE_YOUTUBE_PORT))
        consent = new URL(page.url()).searchParams
        if (untick) await page.getByLabel(untick).uncheck()
        await page.getByRole('button', { name: button }).click()
        await page.waitForURL((url) => url.origin === BASE && url.pathname === '/accounts')
      }
      await connectYoutube('Cancel')
      await sheet(page).getByText('No problem. You can connect YouTube anytime.').waitFor()
      expectEqual(
        'Google is asked to view the channel, upload to it and read its shares, with a refresh token',
        `${consent.get('scope')} ${consent.get('access_type')}`,
        'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/yt-analytics.readonly offline',
      )
      await connectYoutube('Continue without a channel')
      await sheet(page).getByText('That Google account has no YouTube channel.').waitFor()
      await shots(page, 'youtube-no-channel')
      ok('a Google account without a channel is refused with what to do next')
      await connectYoutube('Continue as @danakim', 'https://www.googleapis.com/auth/youtube.readonly')
      await sheet(page).getByText(/needs to view your YouTube account/).waitFor()
      ok('unticking the YouTube scope is refused with the missing-scope message')

      await connectYoutube('Continue as @danakim')
      await sheet(page).getByText('@danakim is connected.').waitFor()
      const channel = await until(
        'the first sync of @danakim',
        () => {
          const [found] = d1Rows(
            `select a.id, a.last_synced_at as syncedAt, a.follower_count as followers, (select count(*) from post p where p.social_account_id = a.id) as posts,
               (select count(*) from post p where p.social_account_id = a.id and p.cover_key is not null) as covers
             from social_account a where a.platform_account_id = 'UCdana'`,
          )
          return found?.syncedAt ? found : null
        },
        60_000,
      )
      expectEqual(
        'the first sync imports the 53 public videos with a cover each, and neither the private one nor the premiere',
        JSON.stringify([channel.followers, channel.posts, channel.covers]),
        '[12300,53,53]',
      )
      await page.goto(`${BASE}/accounts`)
      const videos = page.getByRole('region', { name: 'YouTube @danakim' })
      expectEqual(
        'the Accounts page shows each video by title with views, likes, comments and shares, and a dash for a count YouTube withholds',
        JSON.stringify(
          await videos
            .getByRole('listitem')
            .evaluateAll((cards) => cards.slice(0, 3).map((c) => [c.querySelector('p')?.textContent, ...[...c.querySelectorAll('dd')].map((d) => d.textContent)].join(' '))),
        ),
        JSON.stringify(['YouTube video 0 1K 100 10 —', 'YouTube video 1 2K 200 20 1', 'YouTube video 2 3K — — 2']),
      )
      expectEqual('a video links to YouTube', await videos.getByRole('listitem').first().getByRole('link').getAttribute('href'), 'https://www.youtube.com/watch?v=dana-video-0')
      expectEqual('no YouTube video offers Convert to carousel', await videos.getByRole('button').or(videos.getByRole('link', { name: 'Convert' })).count(), 0)
      const coverUrl = await videos.locator('li img').first().getAttribute('src')
      expectEqual('a cover is served from R2', (await page.request.get(`${BASE}${coverUrl}`)).status(), 200)
      await page.getByRole('button', { name: '@danakim' }).click()
      await shots(page, 'youtube-posts')

      await verifyYoutubeShort({ page, base: BASE, thisBrand, ...shortVideos() })

      await page.goto(`${BASE}/accounts`)
      await openSheet(page)
      await shots(page, 'youtube-accounts')
      await row(page, '@danakim').getByRole('button', { name: 'Disconnect' }).click()
      await row(page, '@danakim').getByText('deletes its posts, imported videos and analytics here').waitFor()
      await shots(page, 'youtube-disconnect')
      await row(page, '@danakim').getByRole('button', { name: 'Disconnect', exact: true }).last().click()
      await sheet(page).getByText('Disconnected @danakim.').waitFor()
      expectEqual(
        'disconnecting revokes access at Google and deletes the channel, its videos, its covers and the post that went only to it',
        JSON.stringify([
          await (await fetch(`http://localhost:${FAKE_YOUTUBE_PORT}/__fake/revoked`)).json(),
          d1Rows(`select (select count(*) from social_account where platform = 'youtube') + (select count(*) from post where platform = 'youtube') +
               (select count(*) from publish_post p where not exists (select 1 from publish_job j where j.post_id = p.id)) as n`)[0].n,
          r2Keys(`accounts/${channel.id}/`).length,
        ]),
        JSON.stringify([['dana'], 0, 0]),
      )
      await page.keyboard.press('Escape')
    }

    // The block after the replies blocks, Reply to comments from a published post, needs replies allowed: it also runs for publish.
    if (block('Auto replies: allow replies on an Instagram account (fake Meta)', ['replies', 'publish'])) {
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

      section('Auto replies: rules')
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

      section('Auto replies: the webhook and public replies (fake Meta signs and delivers)')
      const hook = `${BASE}/api/webhooks/instagram`
      const challenge = await fetch(`${hook}?${new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': devVars.META_WEBHOOK_VERIFY_TOKEN!, 'hub.challenge': '4242' })}`)
      expectEqual("the webhook answers Meta's verification with our verify token", `${challenge.status} ${await challenge.text()}`, '200 4242')
      expectEqual(
        'and refuses another verify token',
        (await fetch(`${hook}?${new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' })}`)).status,
        403,
      )
      expectEqual('an unsigned delivery is refused', (await fetch(hook, { method: 'POST', body: '{"object":"instagram","entry":[]}' })).status, 401)
      // What glendy adds while the watermark is on: the same last line on each public reply and private message.
      const SIGNED = '\n\nthis message was sent with glendy.ai'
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
      expectEqual(
        'the reply is one of the rule’s three, signed with the glendy.ai sign-off (the watermark is on by default)',
        ['Thank you! 💙', 'So glad you’re here!', 'Appreciate you ✨'].map((r) => r + SIGNED).includes(replied.message),
        true,
      )
      await fakeIg('/__fake/instagram/redeliver', { comment: loved.commentId })
      await igComment('Love this again', {})
      await igComment('my own comment', { from: studioId })
      await igComment('a reply', { parent: loved.commentId, from: '17841499999990002' })
      await sleep(2_000)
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
      const repliesUp = async () =>
        JSON.stringify(((await (await fetch(`http://localhost:${FAKE_META_PORT}/__fake/instagram/replies`)).json()) as { commentId: string; message: string }[]).filter((x) => x.commentId === loved.commentId).map((x) => x.message))
      await hydrated(page, 'main button')
      await activityRow.getByRole('button', { name: 'Edit' }).click()
      const yourReply = activityRow.getByLabel('Your reply')
      expectEqual('Edit opens the reply as it reads on Instagram, without the sign-off', await yourReply.inputValue(), replied.message.replace(SIGNED, ''))
      await yourReply.fill('Thanks, Maya!')
      await shots(page, 'replies-activity-edit')
      await activityRow.getByRole('button', { name: 'Reply' }).click()
      await yourReply.waitFor({ state: 'detached' })
      expectEqual('an edited reply replaces the old one on Instagram, signed', await repliesUp(), JSON.stringify([`Thanks, Maya!${SIGNED}`]))
      await fakeIg('/__fake/instagram/fail', { send: 'delete', failure: 'failed' })
      await activityRow.getByRole('button', { name: 'Delete' }).click()
      await activityRow.getByText('Delete this reply from Instagram?').waitFor()
      await activityRow.getByRole('button', { name: 'Delete' }).click()
      await activityRow.getByRole('alert').getByText('Instagram refused it.').waitFor()
      await shots(page, 'replies-activity-delete-refused')
      expectEqual('a delete Instagram refuses leaves the reply up', await repliesUp(), JSON.stringify([`Thanks, Maya!${SIGNED}`]))
      await activityRow.getByRole('button', { name: 'Delete' }).click()
      await activityRow.getByText('Reply deleted').waitFor()
      await shots(page, 'replies-activity-deleted')
      expectEqual('a deleted reply is gone from Instagram', await repliesUp(), '[]')
      await activityRow.getByRole('button', { name: 'Reply' }).click()
      await yourReply.fill('One more time, thank you!')
      await activityRow.getByRole('button', { name: 'Reply' }).click()
      await activityRow.getByText('Replied').waitFor()
      expectEqual('a reply written by hand goes up under the comment', await repliesUp(), JSON.stringify([`One more time, thank you!${SIGNED}`]))

      section('Auto replies: many rules for all posts')
      await page.goto(`${BASE}/replies`)
      const newRule = () => openEditor(page.getByRole('link', { name: 'New rule' }).first().click())
      await newRule()
      await page.getByLabel('Keywords').fill('guide')
      await page.getByRole('button', { name: 'Save rule' }).click()
      await page.waitForURL(`${BASE}/replies`)
      const guideRule = page.getByRole('listitem', { name: 'Rule: All posts' }).filter({ hasText: '“guide”' })
      await guideRule.waitFor()
      await shots(page, 'replies-rules-two-all-posts')
      expectEqual(
        'a second rule for all posts, with its own keyword, is created and listed',
        JSON.stringify(replyRules().map((r) => [r.target, r.trigger, r.keywords])),
        JSON.stringify([['all_posts', 'any_comment', '[]'], ['all_posts', 'keywords', '["guide"]']]),
      )
      await newRule()
      await page.getByLabel('Keywords').fill('Guide')
      await page.getByRole('button', { name: 'Save rule' }).click()
      await page.getByRole('alert').filter({ hasText: 'Another rule for the same posts already uses “guide”. Remove it from one of them.' }).waitFor()
      ok('a rule for all posts that reuses a keyword is refused, naming it')
      await shots(page, 'replies-rule-keyword-taken')
      const guideAsk = await igComment('Guide please', { from: '17841499999990005', username: 'gus.g' })
      await until('the guide rule’s reply', async () => (await fakeSends()).find((x) => x.commentId === guideAsk.commentId) ?? null, 30_000)
      expectEqual(
        'its keyword is answered by it, ahead of the older Any comment rule',
        JSON.stringify(
          d1Rows(
            `select r.keywords from reply_event e join reply_rule r on r.id = e.rule_id where e.brand_id in (${thisBrand}) and e.comment_id = '${guideAsk.commentId}'`,
          ),
        ),
        JSON.stringify([{ keywords: '["guide"]' }]),
      )
      await page.goto(`${BASE}/replies`)
      await newRule()
      await page.getByLabel('Keywords').fill('free guide')
      await page.getByRole('button', { name: 'Save rule' }).click()
      await page.waitForURL(`${BASE}/replies`)
      const freeGuideRule = page.getByRole('listitem', { name: 'Rule: All posts, “free guide”' })
      await freeGuideRule.waitFor()
      await shots(page, 'replies-rules-many-all-posts')
      const freeAsk = await igComment('The free guide please', { from: '17841499999990006', username: 'fay.f' })
      await until('the free guide rule’s reply', async () => (await fakeSends()).find((x) => x.commentId === freeAsk.commentId) ?? null, 30_000)
      expectEqual(
        'a comment two keywords match is answered once, by the longer one, though its rule is newer',
        JSON.stringify(
          d1Rows(
            `select r.keywords from reply_event e join reply_rule r on r.id = e.rule_id where e.brand_id in (${thisBrand}) and e.comment_id = '${freeAsk.commentId}'`,
          ),
        ),
        JSON.stringify([{ keywords: '["free guide"]' }]),
      )
      const guideAgain = await igComment('Oh, the free guide too', { from: '17841499999990005', username: 'gus.g' })
      await until('the free guide rule’s reply to the same person', async () => (await fakeSends()).find((x) => x.commentId === guideAgain.commentId) ?? null, 30_000)
      await igComment('Thank you!', { from: '17841499999990005', username: 'gus.g' })
      expectEqual(
        'the same person gets both keywords’ answers on one post, and Any comment stays quiet after them',
        JSON.stringify(
          d1Rows(
            `select r.keywords from reply_event e join reply_rule r on r.id = e.rule_id where e.brand_id in (${thisBrand}) and e.commenter_id = '17841499999990005' order by e.created_at, r.created_at`,
          ),
        ),
        JSON.stringify([{ keywords: '["guide"]' }, { keywords: '["free guide"]' }]),
      )
      await page.goto(`${BASE}/replies`)
      await newRule()
      const manyWords = Array.from({ length: 24 }, (_, i) => `keyword ${i + 1}`)
      await page.getByLabel('Keywords').fill(manyWords.join(', '))
      await page.getByRole('button', { name: 'Save rule' }).click()
      await page.waitForURL(`${BASE}/replies`)
      const longRule = page.getByRole('listitem', { name: 'Rule: All posts, “keyword 1”' })
      await longRule.waitFor()
      const listed = longRule.getByText('“keyword 24”')
      const clipped = () => listed.evaluate((el) => el.scrollWidth > el.clientWidth)
      const wide = page.viewportSize()!
      await page.setViewportSize({ width: 390, height: 844 })
      expectEqual('a rule with 24 keywords saves, and a phone shows them all, wrapped', await clipped(), false)
      if (process.env.VERIFY_SHOTS) await longRule.screenshot({ path: `${process.env.VERIFY_SHOTS}/replies-rule-long-keywords-row-390.png` })
      await page.setViewportSize(wide)
      expectEqual('a wide screen keeps them on one line', await clipped(), true)
      await shots(page, 'replies-rule-long-keywords')
      // Later steps find the one rule named "All posts".
      for (const extra of [guideRule, freeGuideRule, longRule]) {
        await extra.getByRole('button', { name: 'Delete' }).click()
        await extra.getByRole('button', { name: 'Delete rule' }).click()
        await extra.waitFor({ state: 'detached' })
      }

      section('Auto replies: the next post, excluded words, and a deleted rule')
      await page.goto(`${BASE}/replies`)
      await newRule()
      await page.getByRole('radio', { name: 'Next post' }).check()
      await page.getByLabel('Keywords').fill('menu')
      await page.getByLabel('Exclude words (optional)').fill('Refund')
      await page.getByLabel('Try a comment').fill('menu refund?')
      await page.getByRole('status').filter({ hasText: 'No reply: “Refund” is excluded.' }).waitFor()
      ok('the editor says an excluded word stops the reply')
      await shots(page, 'replies-rule-next-post')
      await page.getByRole('button', { name: 'Save rule' }).click()
      await page.waitForURL(`${BASE}/replies`)
      await page.getByRole('listitem', { name: 'Rule: Next post, “menu”, except “refund”' }).waitFor()
      await shots(page, 'replies-rules-next-post')
      ok('a rule for the next post is listed, with its excluded word')
      const answeredBy = (commentId: string) =>
        JSON.stringify(d1Rows(`select r.trigger, r.target, r.media_id as media from reply_event e join reply_rule r on r.id = e.rule_id where e.brand_id in (${thisBrand}) and e.comment_id = '${commentId}'`))
      const { mediaId: nextPost } = (await fakeIg('/__fake/instagram/publish', { account: studioId, caption: 'Fresh post' })) as { mediaId: string }
      const oldPostAsk = await igComment('menu', { from: '17841499999990007', username: 'ola.o' })
      expectEqual('a comment on an older post is not its business: Any comment answers', answeredBy(oldPostAsk.commentId), JSON.stringify([{ trigger: 'any_comment', target: 'all_posts', media: null }]))
      const menuAsk = await igComment('Menu please', { media: nextPost, from: '17841499999990007', username: 'ola.o' })
      await until('the next-post rule’s reply', async () => (await fakeSends()).find((x) => x.commentId === menuAsk.commentId) ?? null, 30_000)
      expectEqual('once a post goes out, the rule becomes that post’s and answers there', answeredBy(menuAsk.commentId), JSON.stringify([{ trigger: 'keywords', target: 'post', media: nextPost }]))
      const refundAsk = await igComment('menu refund', { media: nextPost, from: '17841499999990008', username: 'rae.r' })
      expectEqual('a comment with the excluded word falls to the next matching rule', answeredBy(refundAsk.commentId), JSON.stringify([{ trigger: 'any_comment', target: 'all_posts', media: null }]))
      await until('the reply to be recorded', () => (d1Rows(`select reply_state as state from reply_event where brand_id in (${thisBrand}) and comment_id = '${menuAsk.commentId}'`)[0]?.state === 'sent' ? true : null))
      await page.goto(`${BASE}/replies`)
      await hydrated(page, 'main button')
      const menuRule = page.getByRole('listitem', { name: 'Rule: One post, “menu”, except “refund”' })
      await menuRule.getByRole('button', { name: 'Delete' }).click()
      await menuRule.getByRole('button', { name: 'Delete rule' }).click()
      await menuRule.waitFor({ state: 'detached' })
      const sentBefore = (await fakeSends()).length
      expectEqual('the deleted rule’s comment is delivered again', JSON.stringify(await fakeIg('/__fake/instagram/redeliver', { comment: menuAsk.commentId })), '{"status":200}')
      await sleep(2_000)
      expectEqual('and is never answered twice, though Any comment matches it', `${answeredBy(menuAsk.commentId)} ${(await fakeSends()).length - sentBefore}`, '[] 0')

      section('Auto replies: a private message with a link')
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
        'a matching comment gets the public reply, then one private message with the link on its own line and the sign-off last',
        `${(await fakeSends()).filter((x) => x.commentId === recipeAsk.commentId).map((x) => x.kind).join(',')} | ${privateMessage.message}`,
        `public,private | Here’s the recipe, enjoy!\nhttps://glendy.ai/recipe${SIGNED}`,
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

      section("Auto replies: Instagram's hourly limit")
      // The account's last hour of private messages is used up. Public replies have no such limit.
      const minute = Math.floor(Date.now() / 60_000) * 60_000
      d1Rows(`insert into reply_rate (key, window_start, count) values ('private:${studioId}', ${minute}, 750) on conflict (key, window_start) do update set count = 750`)
      const capped = await igComment('Recipe now', { from: '17841499999990021', username: 'lee.w' })
      const waiting = await until('the message to wait for the limit', () => {
        const [e] = d1Rows(`select reply_state as reply, dm_state as dm, dm_failure_code as code from reply_event where brand_id in (${thisBrand}) and comment_id = '${capped.commentId}'`)
        return e?.code === 'waiting_limit' ? e : null
      })
      expectEqual(
        'a comment over the account’s 750 messages an hour gets its public reply now, and its message waits',
        `${String(waiting.reply)} ${String(waiting.dm)} ${(await fakeSends()).filter((x) => x.commentId === capped.commentId).map((x) => x.kind).join(',')}`,
        'sent none public',
      )
      await page.goto(`${BASE}/replies/activity`)
      const lee = page.getByRole('listitem', { name: 'Comment by lee.w' })
      await lee.getByText('Message waiting').waitFor()
      await lee.getByText(/Sends after/).waitFor()
      await shots(page, 'replies-activity-waiting')
      ok('Activity says the message is waiting and when it goes out')
      d1Rows(`delete from reply_rate where key = 'private:${studioId}'`)
      d1Rows(`delete from reply_lane where key = 'private:${studioId}'`)
      d1Rows(`update reply_event set dm_state = 'failed', dm_failure_code = 'failed' where comment_id = '${capped.commentId}'`)

      section('Auto replies: Ask first, then the link after the tap')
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
        'the private reply is the first message, signed, with one button and no link yet',
        JSON.stringify([opening.message, opening.button?.type, opening.button?.title]),
        JSON.stringify([`Want the recipe? Tap below.${SIGNED}`, 'postback', 'Send it']),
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
        'the tap, reported with another message id, brings the signed link message to whoever tapped, behind a link button',
        JSON.stringify([linkSend.message, linkSend.recipientId, linkSend.button]),
        JSON.stringify([`Here you go!${SIGNED}`, opening.recipientId, { type: 'web_url', title: 'Open recipe', url: 'https://glendy.ai/recipe' }]),
      )
      expectEqual(
        'D1 records the link sent, to the tap’s sender',
        JSON.stringify(await until('the link to read sent', () => (linkRow()?.state === 'sent' ? linkRow() : null))),
        JSON.stringify({ state: 'sent', sender: opening.recipientId }),
      )
      await fakeIg('/__fake/instagram/tap', { comment: ana.commentId })
      await sleep(2_000)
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
        'when Instagram refuses the button, the link goes out as text in the one private message, signed once',
        JSON.stringify([asText.message, asText.button ?? null]),
        JSON.stringify([`Here you go!\nhttps://glendy.ai/recipe${SIGNED}`, null]),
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

      section('Auto replies: the glendy.ai sign-off, and removing it with the add-on')
      const signOff = () => page.getByRole('checkbox', { name: /sent with glendy\.ai/ })
      const ruleWatermark = () => Number(d1Rows(`select watermark from reply_rule where brand_id in (${thisBrand}) and target = 'all_posts'`)[0].watermark)
      async function editAllPosts() {
        await page.goto(`${BASE}/replies`)
        await openEditor(page.getByRole('listitem', { name: 'Rule: All posts' }).getByRole('link', { name: 'Edit' }).click())
      }
      async function saveRule() {
        await page.getByRole('button', { name: 'Save rule' }).click()
        await page.waitForURL(`${BASE}/replies`)
      }
      /** A new person's comment, and what the fake took for it once `kinds` arrived. */
      async function sendsFor(from: string, username: string, kinds: FakeSend['kind'][]) {
        const { commentId } = await igComment('Recipe please!', { from, username })
        return until(`${kinds.join(' and ')} for ${username}`, async () => {
          const got = (await fakeSends()).filter((x) => x.commentId === commentId)
          return kinds.every((k) => got.some((x) => x.kind === k)) ? { commentId, got } : null
        }, 30_000)
      }
      const message = (got: FakeSend[], kind: FakeSend['kind']) => got.find((x) => x.kind === kind)?.message
      await editAllPosts()
      expectEqual('billing off (self-hosted): the sign-off is on and anyone can turn it off', `${await signOff().isChecked()} ${await signOff().isDisabled()}`, 'true false')
      await preview.getByText('this message was sent with glendy.ai').first().waitFor()
      ok('the preview shows the sign-off as it goes out')

      await restartServer({ BILLING_ENABLED: 'true' })
      await editAllPosts()
      const offer = page.getByRole('dialog', { name: 'Remove the watermark' })
      expectEqual(
        'billing on, no add-on: unticking the sign-off keeps it on and offers the add-on',
        await signOff().click().then(async () => `${await signOff().isChecked()} ${await offer.count()}`),
        'true 1',
      )
      await shots(page, 'replies-sign-off-free')

      const brandId = String(d1Rows(thisBrand)[0].id)
      const userId = String(d1Rows(`select id from user where email = '${user.email}'`)[0].id)
      d1Rows(
        `insert into agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, quantity, auto_reply_addon, current_period_start, current_period_end, stripe_synced_at)
         values ('sub_verify_${run}', '${brandId}', '${userId}', 'cus_verify_${run}', 'active', 1, 0, ${Date.now()}, ${Date.now() + 7 * 86_400_000}, ${Date.now()})`,
      )
      await editAllPosts()
      expectEqual('the monthly plan alone keeps it locked on', await signOff().click().then(async () => `${await signOff().isChecked()} ${await offer.count()}`), 'true 1')
      d1Rows(`update agent_call_subscription set auto_reply_addon = 1 where stripe_subscription_id = 'sub_verify_${run}'`)
      await editAllPosts()
      await signOff().uncheck()
      expectEqual('the add-on unlocks the sign-off', `${await signOff().isChecked()} ${await offer.count()}`, 'false 0')
      await preview.getByText('this message was sent with glendy.ai').first().waitFor({ state: 'detached' })
      await page.getByRole('radio', { name: 'Send the link right away' }).check()
      await page.getByLabel('Message').fill('Here’s the recipe, enjoy!')
      await shots(page, 'replies-sign-off-paid-off')
      await saveRule()
      expectEqual('the brand with the add-on turns it off: D1 stores the rule without the watermark', ruleWatermark(), 0)
      const plain = await sendsFor('17841499999990051', 'cam.d', ['public', 'private'])
      expectEqual(
        'without the watermark the public reply and the private message go out exactly as written',
        JSON.stringify([['Thank you! 💙', 'So glad you’re here!', 'Appreciate you ✨'].includes(message(plain.got, 'public') ?? ''), message(plain.got, 'private')]),
        JSON.stringify([true, 'Here’s the recipe, enjoy!\nhttps://glendy.ai/recipe']),
      )
      await editAllPosts()
      await signOff().check()
      await saveRule()
      expectEqual('and turns it back on', ruleWatermark(), 1)
      await editAllPosts()
      await signOff().uncheck()
      await page.getByRole('radio', { name: 'Ask first' }).check()
      await page.getByLabel('First message').fill('Want the recipe? Tap below.')
      await saveRule()
      const asked = await sendsFor('17841499999990061', 'dee.k', ['private'])
      await fakeIg('/__fake/instagram/tap', { comment: asked.commentId })
      const followed = await until('the unsigned link message', async () => (await fakeSends()).find((x) => x.kind === 'link' && x.commentId === asked.commentId) ?? null, 30_000)
      expectEqual(
        'without the watermark Ask first’s first message and the link after the tap go out as written',
        JSON.stringify([message(asked.got, 'private'), followed.message]),
        JSON.stringify(['Want the recipe? Tap below.', 'Here you go!']),
      )

      d1Rows(`update agent_call_subscription set status = 'canceled' where stripe_subscription_id = 'sub_verify_${run}'`)
      const lapsed = await sendsFor('17841499999990071', 'eli.m', ['public', 'private'])
      expectEqual(
        'the subscription ends: the next comment still gets answered, and the send signs it again though the rule says off',
        JSON.stringify([message(lapsed.got, 'public')?.endsWith(SIGNED), message(lapsed.got, 'private'), ruleWatermark()]),
        JSON.stringify([true, `Want the recipe? Tap below.${SIGNED}`, 0]),
      )
      await editAllPosts()
      expectEqual('and the editor shows the sign-off locked on again', await signOff().click().then(async () => `${await signOff().isChecked()} ${await offer.count()}`), 'true 1')
      await shots(page, 'replies-sign-off-lapsed')
      await restartServer()
    }

    if (block('Auto replies: Reply to comments from a published Instagram post', ['publish'])) {
      // A photo posted to @dana.studio alone, from the composer: its progress row offers Reply to comments.
      await page.goto(`${BASE}/calendar`)
      await hydrated(page, 'main button')
      await page.getByRole('button', { name: '+ New', exact: true }).first().click()
      await page.getByRole('button', { name: 'New post', exact: true }).click()
      const composer = page.getByRole('dialog')
      await composer.getByLabel('Photos or videos').setInputFiles({ name: 'reply.png', mimeType: 'image/png', buffer: await samplePng(page) })
      // @dana.studio alone: the accounts block before this one disconnects some of the others, so turn off what is on.
      const chips = composer.getByRole('group', { name: 'Accounts' })
      await chips.getByRole('button', { name: /dana\.studio/, pressed: true }).waitFor()
      const others = chips.getByRole('button', { pressed: true }).filter({ hasNotText: 'dana.studio' })
      while ((await others.count()) > 0) await others.first().click()
      await composer.getByLabel('Caption', { exact: true }).fill('A photo to reply on')
      await composer.getByRole('button', { name: 'Post to Instagram' }).click()
      await composer.getByRole('link', { name: 'Reply to comments' }).click({ timeout: 60_000 })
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

      await page.goto(`${BASE}/accounts`)
      // Log out next: a click on server-rendered markup before hydration is lost.
      await hydrated(page, 'main button')
    }

    if (block('Returning user', ['login-guards', 'auth-onboarding'])) {
      d1Rows(`delete from mcp_oauth_grant where user_id = (select id from user where email = '${user.email}')`)
      expectEqual('signed in with no agent, /login opens /mcp', await landedOn(page, '/login'), '/mcp')
      expectEqual('signed in with no agent, the rest of the app still opens', await landedOn(page, '/accounts'), '/accounts')
      await hydrated(page, 'main button')
      await logOutFromMenu(page, BASE)
      expectEqual('after log out, /accounts redirects to /login', await landedOn(page, '/accounts'), '/login')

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
      await page.waitForURL(`${BASE}/mcp`)
      ok('email-code login sends a finished user with no agent to /mcp')

      await logOutFromMenu(page, BASE)
      for (const legal of ['privacy', 'terms']) {
        await page.goto(`${BASE}/${legal}`)
        await shot(page, legal)
      }
      expectEqual('signed out, a link to /mcp asks for the login', await landedOn(page, '/mcp?utm_source=email'), '/login')
      await shots(page, 'login')
      await page.getByLabel('Email').fill(user.email)
      await page.getByLabel('Password').fill(user.password)
      await submitWhenTurnstileReady(page, 'Log in')
      await page.waitForURL(`${BASE}/mcp`)
      await page.getByRole('heading', { name: 'Connect an agent' }).waitFor()
      await shots(page, 'login-no-agent')
      ok('password login sends a finished user with no agent to /mcp')
      addAgent()
      await logOutFromMenu(page, BASE)

      section('Signing up again cannot replace an existing password')
      await page.goto(`${BASE}/signup`)
      await page.getByLabel('Email').fill(user.email)
      await page.getByLabel('Password').fill('a-different-password-456')
      since = serverLog.length
      await submitWhenTurnstileReady(page, 'Create account')
      const repeatCode = await codeSentTo(() => serverLog, user.email, since)
      await page.getByLabel('Code').fill(repeatCode)
      await page.getByRole('button', { name: 'Create account' }).click()
      await page.waitForURL(`${BASE}/accounts`)
      ok('existing user who signs up again is just signed in (lands on /accounts)')
      await logOutFromMenu(page, BASE)
      await page.goto(`${BASE}/login`)
      await page.getByLabel('Email').fill(user.email)
      await page.getByLabel('Password').fill('a-different-password-456')
      await submitWhenTurnstileReady(page, 'Log in')
      await page.getByRole('alert').waitFor()
      ok('the second sign-up password was not attached (login rejected)')
      await page.getByLabel('Password').fill(user.password)
      await submitWhenTurnstileReady(page, 'Log in')
      await page.waitForURL(`${BASE}/accounts`)
      ok('the original password still works, and a login with an agent connected lands on /accounts')
      await logOutFromMenu(page, BASE)
    }

    if (block('No account needed: skip the connect step, then disconnect the last account', ['auth-onboarding', 'calendar'])) {
      // Returning user logs out first; --features calendar skips it.
      if (!wants('login-guards') && !wants('auth-onboarding')) await logOutFromMenu(page, BASE)
      const skipper = `verify+skip-${run}@example.com`
      await page.goto(`${BASE}/signup`)
      await page.getByLabel('Email').fill(skipper)
      await page.getByLabel('Password').fill(user.password)
      since = serverLog.length
      await submitWhenTurnstileReady(page, 'Create account')
      await page.getByLabel('Code').fill(await codeSentTo(() => serverLog, skipper, since))
      await page.getByRole('button', { name: 'Create account' }).click()
      await finishWelcomeStory(page, BASE)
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
      expectEqual('leaving the connect step open brings them back to it', await landedOn(page, '/mcp'), '/onboarding/connect')
      await hydrated(page, 'button')
      await page.getByRole('button', { name: 'Skip for now' }).click()
      await page.waitForURL(`${BASE}/onboarding/agent`)
      expectEqual('a skipped connect step is not shown again', await landedOn(page, '/mcp'), '/onboarding/agent')
      d1Rows(`update user set created_at = created_at - ${3 * 86_400_000} where email = '${skipper}'`)
      /** Runs the weekday follow-up job, and returns every event Loops has had. */
      const followUps = async () => {
        await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('0 15 * * mon-fri')}`)
        return JSON.stringify(fakeLoops.events)
      }
      const [{ id: skipperId }] = d1Rows(`select id from user where email = '${skipper}'`)
      const reported = JSON.stringify([{ userId: skipperId, eventName: 'agent_not_connected' }])
      expectEqual('three days after sign-up without an agent, the weekday job tells Loops', await followUps(), reported)
      await finishWithAgent(page, BASE, { recover: true })
      expectEqual('with an agent connected, the weekday job tells Loops nothing more', await followUps(), reported)
      expectEqual('Continue after the agent is gone logs no_agent', serverLog.includes("reason: 'no_agent'"), true)
      await page.goto(`${BASE}/accounts`)
      await page.getByText('No accounts connected yet.').waitFor()
      await shots(page, 'posts-no-accounts')
      ok('Skip for now and an agent finish onboarding on /mcp, and the Accounts page shows its no-accounts empty state')
      for (const [path, empty] of [
        ['/carousels/new', 'No connected accounts yet. Connect one, and its videos show up here.'],
        ['/replies', 'No Instagram account yet'],
      ]) {
        await page.goto(`${BASE}${path}`)
        await page.getByText(empty).waitFor()
        await shots(page, `no-accounts${path.replaceAll('/', '-')}`)
      }
      ok('with no accounts, Video to carousel and Auto replies each show their empty state')
      if (wants('calendar')) await verifyCalendarNoAccounts(page, BASE)

      await page.goto(`${BASE}/accounts`)
      await openSheet(page)
      const sheetTiktok = sheet(page).getByRole('region', { name: 'TikTok accounts' })
      await startPicked(sheetTiktok, '+ Add a TikTok account', 'TikTok')
      await page.waitForURL((url) => url.port === String(FAKE_TIKTOK_PORT))
      await page.getByRole('button', { name: 'Authorize as @dana.cooks' }).click()
      await page.waitForURL((url) => url.origin === BASE && url.pathname === '/accounts')
      await sheet(page).getByText('@dana.cooks is connected.').waitFor()
      ok('a creator who skipped connects an account later from the Accounts page')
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
      ok('the Accounts page is back to its no-accounts empty state')
    }
  } catch (error) {
    await failureShot(failing)
    throw error
  } finally {
    await browser.close()
  }

  if (block('Rate limiting', ['login-guards'])) {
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
  }

  console.log(`\nPASS: ${checksPassed()} checks${selected ? ` (features: ${[...selected].join(', ')})` : ''}`)
}

main()
  .then(() => (process.exitCode = 0))
  .catch((error: unknown) => {
    console.error(`\nFAIL after ${checksPassed()} passing checks:\n  ${error instanceof Error ? error.message : String(error)}`)
    console.error('\n--- last dev server output ---\n' + serverLog.slice(-3000))
    process.exitCode = 1
  })
  .finally(async () => {
    console.log(`\n${timingTable()}`)
    if (KEEP && process.exitCode) {
      console.log(`\n--keep: ${BASE} is up on ${process.env.VERIFY_STATE}, signed up as ${user.email} / ${user.password}. Ctrl-C stops it.`)
      await new Promise((resolve) => process.once('SIGINT', resolve))
    }
    fakeTiktok.close()
    fakeMeta.close()
    fakeYoutube.close()
    fakeApify.close()
    fakeAi.close()
    fakeLoops.close()
    if (server?.pid) process.kill(-server.pid, 'SIGTERM')
    restoreDevVarsAfterVerify()
  })
