// Cloudflare Web Analytics against a production build (port 3170, VERIFY_PORT to change). Chrome opens https://glendy.ai
// with every request answered by the local build, so the page's origin is production's. It loads Cloudflare's real beacon,
// and answers its reports here, so nothing reaches Cloudflare. Checks the tag, a report per route, one count when
// Cloudflare also injects its copy, and no tag on other origins, on the export render pages, or with no token at build.
// It replaces dist/ and deletes it at the end. Exits non-zero at the first failed check.
import { execFileSync, spawn } from 'node:child_process'
import { globSync, readFileSync, rmSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { siteConfig } from '../src/lib/site.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { checksPassed, expectEqual, hydrated, shot, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3170'}`
const TOKEN = 'verify-beacon-token'
const BEACON = 'https://static.cloudflareinsights.com/beacon.min.js'
const LOAD = 1
const TAG = 'script[data-cf-beacon]'
installFakeDevVarsForVerify(BASE)
process.env.VERIFY_STATE ??= freshState(Date.now())

const env = (token: string) => ({ ...process.env, GLENDY_LOCAL_BINDINGS: '1', VITE_PUBLIC_CLOUDFLARE_WEB_ANALYTICS_TOKEN: token, VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: '', VITE_PUBLIC_POSTHOG_HOST: '' })
const build = (token: string) => execFileSync('npx', ['vite', 'build'], { env: env(token), stdio: ['ignore', 'ignore', 'inherit'] })
const beaconFiles = () => globSync('dist/client/**/*.js').filter((file) => readFileSync(file, 'utf8').includes(BEACON))

let log = ''
let server: ReturnType<typeof spawn> | undefined
type Report = { siteToken: string; location: string; eventType: number; lcp?: unknown }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
/** A page whose requests to `origin` reach the local build. `inject` goes before </body>, where Cloudflare puts its copy. */
async function open(origin: string, inject = '') {
  const page = await browser.newPage()
  const reports: Report[] = []
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.route(`${origin}/**`, async (route) => {
    const url = new URL(route.request().url())
    const response = await route.fetch({ url: `${BASE}${url.pathname}${url.search}` })
    if (!inject || !response.headers()['content-type']?.includes('text/html')) return route.fulfill({ response })
    return route.fulfill({ response, body: (await response.text()).replace('</body>', `${inject}</body>`) })
  })
  await page.route('**/cdn-cgi/rum**', (route) => {
    if (route.request().method() === 'POST') reports.push(route.request().postDataJSON() as Report)
    return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'content-type', 'access-control-allow-credentials': 'true' } })
  })
  return { page, reports, errors }
}
const tags = (page: Page) => page.locator(TAG).evaluateAll((all) => all.map((tag) => tag.outerHTML).join('\n'))
/** The pages the beacon counted: it sends one load report per page view, then others with that page's Web Vitals. */
const views = (reports: Report[]) => reports.filter((r) => r.eventType === LOAD).map((r) => `${r.siteToken} ${r.location}`).join('\n')

try {
  // Nothing of the beacon is in a build without the token.
  build('')
  expectEqual('no beacon in a build without the token', beaconFiles().length, 0)

  build(TOKEN)
  expectEqual('the beacon is in the build with the token', beaconFiles().length, 1)
  server = spawn('npx', ['vite', 'preview', '--port', new URL(BASE).port, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: env(TOKEN) })
  for (const s of [server.stdout, server.stderr]) s?.on('data', (d: Buffer) => (log += d))
  await until('the built Worker', () => fetch(`${BASE}/`).then((r) => (r.ok ? true : null), () => null), 60_000)

  const site = await open(siteConfig.url)
  await site.page.goto(`${siteConfig.url}/privacy?test=discard#technical`)
  await until('the report of /privacy', () => site.reports.length || null)
  const tag = `<script type="module" src="${BEACON}" data-cf-beacon="{&quot;token&quot;:&quot;${TOKEN}&quot;,&quot;spa&quot;:true}"></script>`
  expectEqual('one beacon tag on the production origin, with the token and spa', await tags(site.page), tag)
  await shot(site.page, 'web-analytics-production')
  await site.page.getByRole('link', { name: 'Terms of Service', exact: true }).click()
  await until('the Web Vitals of /privacy', () => site.reports.find((r) => r.lcp) ?? null)
  expectEqual('one view for the first page and one for the client-side route after it', views(site.reports), `${TOKEN} ${siteConfig.url}/privacy\n${TOKEN} ${siteConfig.url}/terms`)
  expectEqual('no query or fragment in a report', /discard|technical/.test(JSON.stringify(site.reports)), false)
  expectEqual('no console or hydration error', site.errors.join('\n'), '')

  const injected = `<script defer src="${BEACON}" data-cf-beacon='${JSON.stringify({ version: '2024.11.0', token: TOKEN, r: 1 })}' crossorigin="anonymous"></script>`
  const both = await open(siteConfig.url, injected)
  await both.page.goto(`${siteConfig.url}/privacy`)
  await both.page.locator(TAG).nth(1).waitFor({ state: 'attached' })
  await both.page.getByRole('link', { name: 'Terms of Service', exact: true }).click()
  await until('the Web Vitals of /privacy', () => both.reports.find((r) => r.lcp) ?? null)
  expectEqual("one view per page with Cloudflare's injected copy there too", views(both.reports), views(site.reports))

  const render = await open(siteConfig.url)
  await render.page.goto(`${siteConfig.url}/render/carousels/none?token=none`)
  await hydrated(render.page, 'a')
  expectEqual('no beacon on the export render pages', await tags(render.page), '')
  for (const origin of [BASE, 'https://dev.glendy.ai']) {
    const other = await open(origin)
    await other.page.goto(`${origin}/privacy`)
    await hydrated(other.page, 'a')
    expectEqual(`no beacon on ${origin}`, await tags(other.page), '')
  }
  console.log(`PASS: ${checksPassed()} checks`)
} catch (error) {
  console.error(log.split('\n').slice(-30).join('\n'))
  throw error
} finally {
  await browser.close()
  if (server?.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  rmSync('dist', { recursive: true, force: true })
  restoreDevVarsAfterVerify()
}
