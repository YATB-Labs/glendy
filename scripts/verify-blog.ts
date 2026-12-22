// Drives the public blog at /blog in installed Chrome at desktop (1280) and phone (390) widths, and reads its server-rendered
// HTML: one canonical per page, article Open Graph tags, and JSON-LD that parses (CollectionPage on the index; Article,
// BreadcrumbList and FAQPage on a post with an FAQ). The index filters by topic and search, every post renders, an
// unknown slug is a 404, and the draft sample shows in dev only. With an output dir it saves full-page screenshots and
// a recording per width as mp4 and GIF (needs ffmpeg).
// Usage: `npm run verify:blog [-- <out-dir>]` starts its own `vite dev` on port 3153 (VERIFY_PORT) with local bindings and the
// fake .dev.vars. BLOG_URL drives a server that is already running instead; BLOG_PROD=1 says that server is a production
// build, where the draft must 404.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { landingCopy } from '../src/lib/site.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = process.env.BLOG_URL ?? `http://localhost:${process.env.VERIFY_PORT ?? '3153'}`
const PROD = process.env.BLOG_PROD === '1'
const DRAFT = 'sample-draft-post'
const SPECS = 'instagram-carousel-size-specs-2026'
const CLIP = 'samples/sample-clip.mp4'
let server: ReturnType<typeof spawn> | undefined
function stopServer() {
  if (!server) return
  if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  restoreDevVarsAfterVerify()
}
if (!process.env.BLOG_URL) {
  // Another session's server on this port would answer instead of this checkout's.
  if (await fetch(BASE).then(() => true, () => false)) throw new Error(`${BASE} is already in use: set VERIFY_PORT to a free port`)
  installFakeDevVarsForVerify(BASE)
  const env = { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: process.env.VERIFY_STATE ?? freshState(Date.now()) }
  // The draft's <Video> plays a clip from the blog bucket: a 3-second test pattern made here, put in this run's local R2.
  const clip = `${env.VERIFY_STATE}/sample-clip.mp4`
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=duration=3:size=640x360:rate=24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', clip])
  const put = ['r2', 'object', 'put', `glendy-blog-media/${CLIP}`, '--file', clip, '--content-type', 'video/mp4', '--local', '--persist-to', env.VERIFY_STATE]
  execFileSync('npx', ['wrangler', ...put], { stdio: 'ignore' })
  server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], { stdio: 'ignore', detached: true, env })
  await until('the local Worker', () => fetch(`${BASE}/blog`).then((r) => (r.ok ? true : null), () => null), 60_000).catch((e) => {
    stopServer()
    throw e
  })
}
const OUT = process.argv[2]
if (OUT) mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  failed += +!ok
}

type Head = { status: number; canonicals: string[]; meta: Map<string, string[]>; titles: string[]; jsonLd: Record<string, unknown>[]; badJson: number }
async function head(path: string): Promise<Head> {
  const res = await fetch(`${BASE}${path}`)
  const html = await res.text()
  const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
  const meta = new Map<string, string[]>()
  for (const [tag] of html.matchAll(/<meta\s[^>]*>/g)) {
    const key = attr(tag, 'property') ?? attr(tag, 'name')
    if (key) meta.set(key, [...(meta.get(key) ?? []), attr(tag, 'content') ?? ''])
  }
  const canonicals = [...html.matchAll(/<link\s[^>]*rel="canonical"[^>]*>/g)].map(([tag]) => attr(tag, 'href') ?? '')
  const titles = [...html.matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1])
  let badJson = 0
  const jsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap(([, body]) => {
    try {
      return [JSON.parse(body)]
    } catch {
      badJson++
      return []
    }
  })
  return { status: res.status, canonicals, meta, titles, jsonLd, badJson }
}
const one = (h: Head, key: string) => (h.meta.get(key)?.length === 1 ? h.meta.get(key)![0] : undefined)
const types = (h: Head) => h.jsonLd.map((j) => j['@type'])

// Server-rendered head, read the way a crawler sees it.
const index = await head('/blog')
check(index.status === 200, '/blog renders')
check(index.canonicals.length === 1 && index.canonicals[0] === 'https://glendy.ai/blog', `/blog has one canonical, https://glendy.ai/blog (${index.canonicals.join(', ')})`)
check(index.titles.length === 1 && one(index, 'og:url') === 'https://glendy.ai/blog', `/blog has one <title> (${index.titles.join(' | ')}) and og:url points at it`)
check(index.badJson === 0 && types(index).includes('CollectionPage'), `/blog JSON-LD parses and has a CollectionPage (${types(index).join(', ')})`)
const listed = await fetch(`${BASE}/blog`).then((r) => r.text())
const slugs = [...new Set([...listed.matchAll(/href="\/blog\/([a-z0-9-]+)"/g)].map((m) => m[1]))]
check(slugs.length > 0, `/blog links ${slugs.length} posts (${slugs.join(', ')})`)
check(slugs.includes(DRAFT) === !PROD, `the draft sample is ${PROD ? 'hidden from' : 'listed on'} /blog in ${PROD ? 'production' : 'dev'}`)

let faqSeen = false
for (const slug of slugs) {
  const h = await head(`/blog/${slug}`)
  const url = `https://glendy.ai/blog/${slug}`
  check(h.status === 200, `/blog/${slug} renders`)
  check(h.canonicals.length === 1 && h.canonicals[0] === url && one(h, 'og:url') === url, `/blog/${slug}: one canonical and og:url, both ${url}`)
  check(h.titles.length === 1 && !!one(h, 'description') && !!one(h, 'og:title') && !!one(h, 'twitter:title'), `/blog/${slug}: exactly one title, description, og:title and twitter:title`)
  check(one(h, 'og:type') === 'article' && /^\d{4}-\d{2}-\d{2}/.test(one(h, 'article:published_time') ?? '') && /^\d{4}-\d{2}-\d{2}/.test(one(h, 'article:modified_time') ?? ''), `/blog/${slug}: og:type article with published and modified times`)
  check(/^https:\/\//.test(one(h, 'og:image') ?? ''), `/blog/${slug}: og:image is absolute (${one(h, 'og:image')})`)
  check(h.badJson === 0 && types(h).includes('Article') && types(h).includes('BreadcrumbList'), `/blog/${slug}: JSON-LD parses, with Article and BreadcrumbList (${types(h).join(', ')})`)
  const faq = h.jsonLd.find((j) => j['@type'] === 'FAQPage') as { mainEntity?: { name: string; acceptedAnswer: { text: string } }[] } | undefined
  if (faq) {
    faqSeen = true
    check(!!faq.mainEntity?.length && faq.mainEntity.every((q) => q.name && q.acceptedAnswer.text), `/blog/${slug}: FAQPage has ${faq.mainEntity?.length} questions, each answered`)
  }
}
check(faqSeen, 'at least one post emits FAQPage JSON-LD')
check((await head('/blog/no-such-post')).status === 404, 'an unknown slug is a 404')
if (PROD) check((await head(`/blog/${DRAFT}`)).status === 404, 'the draft sample is a 404 in production')
const sitemap = await (await fetch(`${BASE}/sitemap.xml`)).text()
check(
  ['/blog', ...slugs.filter((s) => s !== DRAFT).map((s) => `/blog/${s}`)].every((p) => sitemap.includes(`<loc>https://glendy.ai${p}</loc>`)) && sitemap.includes(`/blog/${DRAFT}<`) === !PROD,
  `sitemap.xml lists /blog and every published post${PROD ? ', not the draft' : ''}`,
)
const specsHtml = await fetch(`${BASE}/blog/${SPECS}`).then((r) => r.text())
check(specsHtml.includes('aria-label="Aspect ratio"') && specsHtml.replace(/<!-- -->/g, '').includes('Portrait</span> · 1080×1350 px'), `/blog/${SPECS}: the server's HTML already has the imported AspectRatios graphic`)
check((await fetch(`${BASE}/blog-media/no-such-file.mp4`)).status === 404, 'a missing /blog-media key is a 404')
if (!PROD) {
  const full = await fetch(`${BASE}/blog-media/${CLIP}`)
  await full.arrayBuffer()
  const part = await fetch(`${BASE}/blog-media/${CLIP}`, { headers: { range: 'bytes=0-99' } })
  await part.arrayBuffer()
  check(full.status === 200 && full.headers.get('content-type') === 'video/mp4' && /immutable/.test(full.headers.get('cache-control') ?? ''), `/blog-media/${CLIP} streams from the blog bucket as video/mp4, cached as immutable`)
  check(part.status === 206 && part.headers.get('content-range') === `bytes 0-99/${full.headers.get('content-length')}`, `/blog-media/${CLIP} answers a Range request with 206, so the video can seek`)
}

const WIDTHS = [
  ['desktop', 1280, 800],
  ['mobile', 390, 844],
] as const
const errors: string[] = []
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const [name, width, height] of WIDTHS) {
    const viewport = { width, height }
    const context = await browser.newContext({ viewport, deviceScaleFactor: 2, ...(OUT ? { recordVideo: { dir: `${OUT}/raw-${name}`, size: viewport } } : {}) })
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`${BASE}/blog`, { waitUntil: 'networkidle' })
    check((await page.locator('h1').count()) === 1, `${name}: /blog has one h1`)
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, `${name}: /blog does not scroll sideways`)
    if (OUT) await page.screenshot({ path: `${OUT}/blog-index-${name}.png`, fullPage: true })
    const cta = await page.getByRole('link', { name: landingCopy.cta.start }).getAttribute('href')
    check(cta === '/signup', `${name}: the CTA's "${landingCopy.cta.start}" goes to /signup (${cta})`)

    const cards = () => page.locator('main a[href^="/blog/"]').count()
    const all = await cards()
    const search = page.getByRole('searchbox').or(page.getByRole('textbox')).first()
    await search.fill('zzzz-no-such-post')
    check((await cards()) === 0, `${name}: a search with no matches shows no posts`)
    if (OUT) await page.screenshot({ path: `${OUT}/blog-index-no-matches-${name}.png` })
    await search.fill('')
    check((await cards()) === all, `${name}: clearing the search brings back all ${all} post links`)

    const first = slugs.find((s) => s !== DRAFT) ?? slugs[0]
    await page.locator(`main a[href="/blog/${first}"]`).first().click()
    // The URL changes before the post's loader resolves, so wait for the post itself.
    const crumbs = await page.getByRole('navigation', { name: 'Breadcrumb' }).waitFor({ timeout: 10_000 }).then(() => true, () => false)
    check(crumbs && new URL(page.url()).pathname === `/blog/${first}`, `${name}: clicking a card opens /blog/${first} in the app, with breadcrumbs`)
    check((await page.locator('h1').count()) === 1, `${name}: /blog/${first} has exactly one h1`)
    check((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, `${name}: /blog/${first} does not scroll sideways`)
    const broken = await page.evaluate(() => [...document.images].filter((img) => img.complete && img.naturalWidth === 0).map((img) => img.src))
    check(broken.length === 0, `${name}: every image on the post loads${broken.length ? ` (broken: ${broken.join(', ')})` : ''}`)
    if (OUT) await page.screenshot({ path: `${OUT}/blog-post-${name}.png`, fullPage: true })
    const summary = page.locator('details summary').first()
    if (await summary.count()) {
      await summary.scrollIntoViewIfNeeded()
      await summary.click()
      check(await page.locator('details').first().evaluate((d) => (d as HTMLDetailsElement).open), `${name}: an FAQ question opens`)
    }
    const missing = await page.goto(`${BASE}/blog/no-such-post`)
    check(missing?.status() === 404, `${name}: /blog/no-such-post shows the not-found page with a 404`)
    if (OUT) await page.screenshot({ path: `${OUT}/blog-404-${name}.png` })
    // The graphic is a live React component after hydration, not just server HTML: picking a ratio changes its caption.
    await page.goto(`${BASE}/blog/${SPECS}`, { waitUntil: 'networkidle' })
    const ratios = page.getByRole('group', { name: 'Aspect ratio' })
    await ratios.scrollIntoViewIfNeeded()
    await ratios.getByRole('button', { name: '3:4' }).click()
    const caption = ratios.locator('xpath=following-sibling::figcaption')
    const live = await caption.filter({ hasText: 'Tallest · 1080×1440 px' }).waitFor({ timeout: 5000 }).then(() => true, () => false)
    check(live && (await ratios.getByRole('button', { name: '3:4' }).getAttribute('aria-pressed')) === 'true', `${name}: clicking 3:4 in the post's imported graphic shows "Tallest · 1080×1440 px"`)
    const graphic = page.locator('figure', { has: ratios })
    const fits = await graphic.evaluate((f) => [...f.querySelectorAll('*')].every((el) => el.getBoundingClientRect().right <= f.getBoundingClientRect().right + 0.5))
    check(fits && (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) === 0, `${name}: the graphic fits its column and /blog/${SPECS} does not scroll sideways`)
    if (OUT) {
      await page.waitForTimeout(400)
      await graphic.screenshot({ path: `${OUT}/blog-component-${name}.png` })
    }
    if (!PROD) {
      await page.goto(`${BASE}/blog/${DRAFT}`, { waitUntil: 'networkidle' })
      const video = page.locator(`video[src="/blog-media/${CLIP}"]`)
      await video.scrollIntoViewIfNeeded()
      const duration = await video.evaluate((v: HTMLVideoElement) => new Promise<number>((resolve) => (v.readyState >= 1 ? resolve(v.duration) : v.addEventListener('loadedmetadata', () => resolve(v.duration), { once: true }))))
      check(Math.abs(duration - 3) < 0.2, `${name}: the draft's <Video> loads the clip from R2 (${duration.toFixed(1)}s)`)
      if (OUT) {
        await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 1.5 })
        await page.waitForTimeout(400)
        await page.locator('figure', { has: video }).screenshot({ path: `${OUT}/blog-video-${name}.png` })
      }
    }
    await context.close()
    if (OUT) {
      const raw = await page.video()!.path()
      const mp4 = `${OUT}/blog-${name}.mp4`
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4])
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', mp4, '-vf', `fps=10,scale=${Math.min(width, 640)}:-1`, `${OUT}/blog-${name}.gif`])
      rmSync(`${OUT}/raw-${name}`, { recursive: true, force: true })
    }
  }
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join('; ')}` : ''}`)
} finally {
  await browser.close()
  stopServer()
}
process.exit(failed ? 1 : 0)
