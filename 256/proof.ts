// LABEL=before|after AGENT=true|false node proof.ts : seeds a carousel on a fresh local Worker, measures and films the editor.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Page } from 'playwright-core'
import { codeSentTo, hydrated, submitWhenTurnstileReady } from '../../scripts/verify-harness.ts'
import { freshState } from '../../scripts/verify-state.ts'
const LABEL = process.env.LABEL!, AGENT = process.env.AGENT ?? 'false', PORT = process.env.PORT ?? '3177', BASE = `http://localhost:${PORT}`, MCP = `${BASE}/api/mcp`
const OUT = join(import.meta.dirname, `${LABEL}-agent-${AGENT}`); mkdirSync(OUT, { recursive: true })
if (!existsSync('.dev.vars')) throw new Error('run through proof.sh')
const state = (process.env.VERIFY_STATE = freshState(Date.now()))
const token = `glendy_at_${randomBytes(24).toString('hex')}`, hash = createHash('sha256').update(token).digest('hex'), future = Date.now() + 3600_000
const d1 = (sql: string) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', state, '--json', '--command', sql], { encoding: 'utf8' })
d1(`INSERT INTO user (id, name, email, email_verified) VALUES ('u1','Ada','ada-if@example.com',1);
INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1','u1','Demo brand',1);
INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('u1','Ada','creator',${Date.now()});
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('c1','Verify','["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES ('g1','u1','c1','127.0.0.1:9999','mcp','${MCP}','${hash}',${future},'${hash}r',${future});`)
let log = ''
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', GLENDY_AGENT_ENABLED: AGENT } })
for (const s of [server.stdout, server.stderr]) s.on('data', (d: Buffer) => (log += d))
const call = async (name: string, args: object): Promise<any> => {
  const r = await fetch(MCP, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  return ((await r.json()) as any).result.structuredContent
}
const text = (t: string) => ({ type: 'text', text: t, x: 0.08, y: 0.4, w: 0.84, rotation: 0, opacity: 1, background: null, font: 'Inter', size: 0.08, weight: 800, color: '#ffffff', align: 'center', outline: null })
let failed = 0
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) failed++ }
const measure = (page: Page) => page.evaluate(() => {
  const w = (s: string) => { const e = [...document.querySelectorAll(s)].find((x) => (x as HTMLElement).offsetWidth); const r = e?.getBoundingClientRect(); return r ? [Math.round(r.left), Math.round(r.right)] : null }
  const clipped = [...document.querySelectorAll('header button, header input, header a, [aria-label="Final Carousel"] > div:first-child button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < 0) }).length
  return { sidebar: w('nav[aria-label=App]'), rail: w('nav[aria-label="Editor tools"]'), panel: w('nav[aria-label="Editor tools"] + aside'), board: w('[aria-label="Carousel workspace"]'), inspector: w('[aria-label=Inspector]'), headerH: Math.round(document.querySelector('header')?.getBoundingClientRect().height ?? 0), pageOverflow: document.documentElement.scrollWidth - innerWidth, clipped }
})
try {
  for (let i = 0; i < 200; i++) if (await fetch(BASE).then((r) => r.ok, () => false)) break; else await new Promise((r) => setTimeout(r, 300))
  // Each page gets its own carousel, so concurrent drags never meet.
  const seed = async () => {
  const id = (await call('create_carousel', { brandId: 'b1', title: 'How to plan a week of posts' })).carousel.id
  const first = (await call('get_carousel', { carouselId: id })).slides[0].id
  await call('update_frame', { carouselId: id, frameId: first, background: '#18181b', layers: [text('Plan a week of posts')] })
  const made = await call('create_frame', { carouselId: id, frames: [{ background: '#3157d0', layers: [text('Pick one idea')] }, { background: '#18181b', layers: [text('Batch the slides')] }] })
  await call('update_carousel', { carouselId: id, ops: made.frameIds.map((slideId: string, i: number) => ({ op: 'slide.link', slideId, toIndex: i + 1, swap: false })) })
  const conv = JSON.parse(d1(`SELECT conversion_id AS c FROM carousel WHERE id='${id}'`))[0].results[0].c
  return { id, url: `${BASE}/carousels/${conv}/${id}` }
  }
  const seeds = new Map<number, { id: string; url: string }>()
  for (const w of [0, 1024, 1280, 1440, 768, 390]) seeds.set(w, await seed())
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const login = await browser.newContext(); const p = await login.newPage()
    await p.goto(`${BASE}/login`); await hydrated(p, 'button')
    await p.getByRole('button', { name: 'Email me a login code instead' }).click(); await p.getByLabel('Email').fill('ada-if@example.com')
    const since = log.length; await submitWhenTurnstileReady(p, 'Email me a code')
    await p.getByLabel('Code').fill(await codeSentTo(() => log, 'ada-if@example.com', since))
    await p.getByRole('button', { name: 'Log in' }).click(); await p.waitForURL((u) => u.pathname !== '/login')
    const storageState = await login.storageState()
    const open = async (page: Page, to: string) => { await page.goto(to); await page.locator('[data-canvas]').first().waitFor(); await hydrated(page, 'button'); await page.waitForTimeout(900) }
    const nav = (page: Page) => page.getByRole('navigation', { name: 'App' }), rail = (page: Page) => page.getByRole('navigation', { name: 'Editor tools' })
    const film = (async () => {
    const { url } = seeds.get(0)!
    const ctx = await browser.newContext({ storageState, viewport: { width: 1440, height: 900 }, recordVideo: { dir: OUT, size: { width: 1440, height: 900 } } }); const page = await ctx.newPage()
    await open(page, url)
    if (LABEL === 'after') {
      check((await page.getByRole('button', { name: /Back to (the app menu|board|Glendy)/ }).count()) === 0, 'neither toggle button exists')
      for (const tool of ['Text', 'Elements', 'Uploads', 'Carousels', 'Text']) { await rail(page).getByRole('button', { name: tool }).click(); await page.waitForTimeout(900); check(await nav(page).isVisible(), `film: sidebar open with ${tool}`) }
      await page.getByRole('button', { name: 'Add a heading' }).click(); await page.waitForTimeout(1200); check(await nav(page).isVisible(), 'film: sidebar open after adding a heading')
      for (const [name, path] of [['Uploads', '/uploads'], ['Carousels', '/carousels'], ['Content calendar', '/calendar']]) {
        await nav(page).getByRole('link', { name, exact: true }).click(); await page.waitForURL((u) => u.pathname === path); await page.waitForTimeout(900); check(true, `film: ${name} link leaves the editor for ${path}`)
        await page.goto(url); await page.locator('[data-canvas]').first().waitFor(); await page.waitForTimeout(600)
      }
    } else { await page.getByRole('button', { name: 'Back to the app menu' }).click(); await page.waitForTimeout(1200); await rail(page).getByRole('button', { name: 'Text' }).click(); await page.waitForTimeout(1200) }
    const video = page.video()!; await ctx.close(); renameSync(await video.path(), join(OUT, 'flow.webm'))
    })()
    await Promise.all([film, ...[1024, 1280, 1440, 768, 390].map(async (width) => {
      const { id, url } = seeds.get(width)!
      const page = await (await browser.newContext({ storageState, viewport: { width, height: width < 700 ? 844 : 800 } })).newPage()
      await open(page, url); await page.screenshot({ path: join(OUT, `${width}-open.png`) }); console.log(width, 'open', JSON.stringify(await measure(page)))
      if (width >= 1024) {
        if (LABEL === 'before') { await page.getByRole('button', { name: 'Back to the app menu' }).click(); await page.waitForTimeout(300); await page.screenshot({ path: join(OUT, `${width}-nav.png`) }) }
        for (const tool of ['Text', 'Uploads']) {
          await rail(page).getByRole('button', { name: tool }).click(); await page.waitForTimeout(500)
          await page.screenshot({ path: join(OUT, `${width}-${tool}.png`) }); console.log(width, tool, JSON.stringify(await measure(page)))
          if (LABEL === 'after') check(await nav(page).isVisible(), `${width}: sidebar visible with ${tool} open`)
        }
      }
      if (width === 1440) { // control: the same drag with no tool open, on both branches
        await rail(page).getByRole('button', { name: 'Uploads' }).click(); await page.waitForTimeout(400)
        const l = page.locator('[data-canvas]').getByRole('button', { name: /^Text · Pick|^Text · Plan/ }).first(), b = (await l.boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2
        await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 10; i++) { await page.mouse.move(x, y + i * 5); await page.waitForTimeout(20) } await page.mouse.up(); await page.waitForTimeout(1500)
        console.log('1440 control drag: width', b.width, '->', (await l.boundingBox())!.width)
      }
      if (LABEL === 'after' && width === 1024) {
        const inspector = page.getByRole('region', { name: 'Inspector' }), panel = page.getByRole('complementary', { name: 'Uploads' })
        check((await panel.isVisible()) && !(await inspector.isVisible()), '1024: the open tool shows, not the inspector')
        const layer = page.locator('[data-canvas]').getByRole('button', { name: /^Text · Plan/ }).first()
        const top = async () => (await call('get_carousel', { carouselId: id })).slides[0].layers[0].top
        await page.evaluate(() => { const log: string[] = ((window as any).sizes = []); const o = new ResizeObserver((es) => { for (const e of es) log.push(`${e.target.tagName}:${e.target.getAttribute('aria-label') ?? ''} ${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)} ${document.querySelector('header')?.innerText.replace(/\s+/g, ' ')}`) }); for (const e of document.querySelectorAll('header, [aria-label="Final Carousel"], [aria-label="Carousel workspace"], [data-workspace]')) o.observe(e) })
        const y0 = await top(), b = (await layer.boundingBox())!, cx = b.x + b.width / 2, cy = b.y + b.height / 2
        await page.mouse.move(cx, cy); await page.mouse.down(); for (let i = 1; i <= 10; i++) { await page.mouse.move(cx, cy + i * 5); await page.waitForTimeout(20) } await page.mouse.up(); await page.waitForTimeout(1500)
        console.log('sizes', JSON.stringify(await page.evaluate(() => (window as any).sizes)))
        const y1 = await top(), moved = (await layer.boundingBox())!
        check(y1 > y0 && Math.abs(moved.x - b.x) < 2 && moved.width === b.width, `1024: dragging a layer with a tool open moves it (top ${y0} -> ${y1}, x ${b.x} -> ${moved.x}, w ${b.width} -> ${moved.width}) and the board stays put`)
        const m = await measure(page); check((await inspector.isVisible()) && m.board![0] === 640 && m.inspector![1] <= 640, `1024: the layer's inspector covers the tool panel ${JSON.stringify(m)}`)
        await page.screenshot({ path: join(OUT, '1024-layer.png') })
        await rail(page).getByRole('button', { name: 'Uploads' }).click(); await page.waitForTimeout(300)
        check((await panel.isVisible()) && !(await inspector.isVisible()), '1024: the rail tab brings the tool back')
        await layer.dblclick(); await page.waitForTimeout(400)
        check(await page.evaluate(() => (document.activeElement as HTMLElement)?.isContentEditable || document.activeElement?.tagName === 'TEXTAREA'), '1024: double-click edits the text')
        await page.keyboard.press('Escape')
        await rail(page).getByRole('button', { name: 'Text' }).click(); await rail(page).getByRole('button', { name: 'Text' }).click(); await page.waitForTimeout(300)
        check((await inspector.isVisible()) && (await measure(page)).panel === null, '1024: closing the tool docks the inspector again')
      }
      if (LABEL === 'after' && width < 1024) {
        await page.getByRole('toolbar', { name: 'Tools' }).getByRole('button', { name: 'Uploads' }).click(); await page.waitForTimeout(400); await page.screenshot({ path: join(OUT, `${width}-Uploads.png`) })
        await page.getByRole('link', { name: 'Back to Video to carousel' }).filter({ visible: true }).click(); await page.waitForURL((u) => u.pathname === '/carousels'); check(await nav(page).isVisible(), `${width}: Back leaves the editor for a page with the app nav`)
      }
      await page.context().close()
    })])
  } finally { await browser.close() }
} finally { process.kill(-server.pid!); writeFileSync(join(OUT, 'server.log'), log) }
process.exitCode = failed ? 1 : 0
