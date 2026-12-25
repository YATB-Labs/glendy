import { execFileSync, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { chromium } from 'playwright-core'
import { LOCALE_CODES, LOCALES } from './src/i18n/config.ts'
import { parseBody } from './src/lib/changelog.ts'
import { readEntry } from './scripts/content-translations.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './scripts/verify-fake-dev-vars.ts'
import { hydrated, until } from './scripts/verify-harness.ts'
import { freshState } from './scripts/verify-state.ts'
const BASE = 'http://localhost:3173', OUT = process.argv[2]
mkdirSync(OUT, { recursive: true })
let failed = 0
const check = (ok: boolean, m: string) => { console.log(`${ok ? '✓' : '✗'} ${m}`); failed += +!ok }
const STATE = (process.env.VERIFY_STATE = freshState(Date.now()))
installFakeDevVarsForVerify(BASE)
execFileSync('cp', ['.dev.vars', 'dist/server/.dev.vars'])
const D = join(STATE, 'drafts'); mkdirSync(D, { recursive: true })
const META = { 'glendy-is-here': ['2026-12-22', 'v1.0'], '500-free-calls-a-week': ['2026-12-23', 'v1.1'] }
const files: string[] = []
await Promise.all(Object.entries(META).map(async ([slug, [date, version]]) => {
  const e = readEntry(`content/changelog/${slug}/en.md`)
  await Promise.all(parseBody(e.body).map(async (b) => {
    if (b.kind !== 'image') return
    const f = join(D, b.src.replace('/site/changelog/', '')); mkdirSync(dirname(f), { recursive: true })
    writeFileSync(f, Buffer.from(await (await fetch(`https://glendy.ai${b.src}`)).arrayBuffer()))
  }))
  const f = join(D, `${date}-${slug}.md`); files.push(f)
  writeFileSync(f, `---\ntitle: ${e.title}\ndate: ${date}\nversion: ${version}\ncategory: [Editor]\nsummary: ${e.summary}\nprNumbers: []\ninApp: true\n---\n${e.body}\n`)
}))
execFileSync('npm', ['run', '-s', 'changelog:publish', '--', ...files, '--persist-to', STATE], { stdio: 'inherit' })
const server = spawn('npx', ['vite', 'preview', '--port', '3173', '--strictPort'], { stdio: 'ignore', detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1' } })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await until('preview', () => fetch(`${BASE}/blog`).then((r) => (r.ok ? true : null), () => null), 60_000)
  const REACH = 'instagram-video-vs-carousel-reach', SPECS = 'instagram-carousel-size-specs-2026', HOW = 'how-to-turn-a-tiktok-into-an-instagram-carousel'
  const removed = new Set([`ja/${REACH}`, `ar/${REACH}`])
  const langs = LOCALE_CODES.filter((l) => l !== 'en')
  const jobs = langs.flatMap((lang) => ['/blog', `/blog/${HOW}`, `/blog/${SPECS}`, `/blog/${REACH}`, '/changelog'].map((path) => ({ lang, path })))
  const errors: string[] = []; const bad: string[] = []; let ok = 0, fell = 0
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const sweep = Promise.all(Array.from({ length: 5 }, async () => {
    const page = await ctx.newPage()
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`))
    page.on('console', (m) => { if (m.type() === 'error' && /hydrat/i.test(m.text())) errors.push(`${page.url()}: ${m.text()}`) })
    for (let job; (job = jobs.shift()); ) {
      const at = `/${job.lang}${job.path}`, gone = removed.has(`${job.lang}/${job.path.slice(6)}`)
      const res = await page.goto(BASE + at, { waitUntil: 'load' })
      const p = await page.evaluate(() => ({ lang: document.documentElement.lang, dir: document.documentElement.dir, canon: [...document.querySelectorAll<HTMLLinkElement>('link[rel=canonical]')].map((l) => l.getAttribute('href')), alt: document.querySelectorAll('link[rel=alternate][hreflang]').length, robots: document.querySelector('meta[name=robots]')?.getAttribute('content') ?? '', over: document.documentElement.scrollWidth - innerWidth, h1: document.querySelector('h1')?.getAttribute('lang') ?? '', raw: /\*\*/.test(document.querySelector('main')!.textContent!) }))
      const want = job.path === `/blog/${REACH}` ? 49 : 51
      const good = res?.status() === 200 && p.lang === job.lang && p.dir === LOCALES[job.lang].dir && p.over === 0 && !p.raw &&
        (gone ? p.robots.includes('noindex') && p.canon.join() === `https://glendy.ai${job.path}` && p.h1 === 'en' : !p.robots && p.canon.join() === `https://glendy.ai${at}` && p.alt === want)
      if (good) { ok++; if (gone) fell++ } else bad.push(`${at} ${res?.status()} ${JSON.stringify(p)}`)
    }
  }))
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }); const m = await phone.newPage(); await m.goto(`${BASE}/ml/blog/${SPECS}`); await m.screenshot({ path: `${OUT}/ml-phone.png` })
  const wide = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await Promise.all([['ja', `/blog/${HOW}`], ['he', `/blog/${SPECS}`], ['ur', `/blog/${HOW}`], ['hi', `/blog/${SPECS}`], ['th', `/blog/${REACH}`], ['my', `/blog/${REACH}`], ['ta', '/blog'], ['zh-Hans', '/changelog'], ['de', '/changelog'], ['fa', '/changelog'], ['ar', `/blog/${REACH}`]].map(async ([l, path]) => {
    const page = await wide.newPage(); await page.goto(`${BASE}/${l}${path}`, { waitUntil: 'networkidle' })
    await page.screenshot({ path: `${OUT}/${l}${path.replaceAll('/', '-').slice(0, 24)}.png` }); if (path !== '/blog' && l !== 'ar') { await page.mouse.wheel(0, 1500); await page.waitForTimeout(500); await page.screenshot({ path: `${OUT}/${l}${path.replaceAll('/', '-').slice(0, 24)}-2.png` }) }
    await page.close()
  }))
  const rec = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: `${OUT}/raw`, size: { width: 1280, height: 800 } } })
  const v = await rec.newPage(); await v.goto(`${BASE}/blog/${HOW}`)
  for (const l of ['ja', 'he', 'hi', 'zh-Hant'] as const) {
    await hydrated(v, 'footer [role=combobox]'); await v.locator('footer [role=combobox]').scrollIntoViewIfNeeded(); await v.locator('footer [role=combobox]').click(); await v.waitForTimeout(500)
    await v.getByRole('option', { name: LOCALES[l].label }).click(); await v.waitForURL(`${BASE}/${l}/blog/${HOW}`); await v.evaluate(() => scrollTo(0, 0)); await v.waitForTimeout(1300)
  }
  check(true, 'the footer’s language list switches one post through ja, he, hi and zh-Hant')
  await sweep
  check(!bad.length && ok === langs.length * 5, `${ok} of ${langs.length * 5} localized pages at 390 px: 200, right lang and dir, self canonical, hreflang, no sideways scroll, no literal Markdown${bad.map((b) => `\n    ${b}`).join('')}`)
  check(fell === 2, `${fell} posts whose translation was removed show the English, noindex, canonical to English`)
  const ja = await (await fetch(`${BASE}/ja/changelog`)).text()
  check(/<h2 lang="en"[^>]*>glendy 1\.0/.test(ja) && ja.includes(readEntry('content/changelog/500-free-calls-a-week/ja.md').title), '/ja/changelog shows the entry without a translation in English beside the translated one')
  check(!errors.length, `no page or hydration errors ${errors.slice(0, 5).join('\n')}`)
  const sm = await (await fetch(`${BASE}/sitemap.xml`)).text()
  const locs = [...sm.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => new URL(m[1]).pathname).filter((p) => /^\/[^/]+\/(blog|changelog)/.test(p))
  check(locs.length === langs.length * 5 - 2, `sitemap lists ${locs.length} localized pages, not the 2 that fall back`)
  await rec.close(); const raw = await v.video()!.path()
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/languages.mp4`])
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${OUT}/languages.mp4`, '-vf', 'fps=6,scale=800:-1', `${OUT}/languages.gif`])
  execFileSync('rm', ['-r', `${OUT}/raw`])
} finally { await browser.close(); if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch {} ; restoreDevVarsAfterVerify() }
process.exit(failed ? 1 : 0)
