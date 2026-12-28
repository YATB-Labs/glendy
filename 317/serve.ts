// Local proof server for GE-87: fresh D1/R2 state, fake providers, a signed-up test user, seeded posts. Up until killed.
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from '../../scripts/verify-fake-dev-vars.ts'
import { d1Rows, signUpAndOnboard, until } from '../../scripts/verify-harness.ts'
import { freshState } from '../../scripts/verify-state.ts'

const DIR = '.pr-artifacts/ge-87'
const BASE = 'http://localhost:3287'
const STATE = freshState(Date.now())
process.env.VERIFY_STATE = STATE

const browser = await chromium.launch({ channel: 'chrome', headless: true })
const text = (bg: string, fg: string, html: string) =>
  `<body style="margin:0;width:1080px;height:1350px;background:${bg};color:${fg};font:800 104px/1.12 system-ui;text-align:center;position:relative">${html}</body>`
const COVERS: Record<string, string> = {
  avatar: text('#f4c7a1', '#7a3b12', '<div style="font-size:620px;padding-top:270px">D</div>'),
  reel: text('linear-gradient(160deg,#7c5a43,#2e1f18)', '#fff', '<div style="padding-top:150px">Sourdough<br>from scratch</div><div style="font-size:420px;margin-top:80px">🍞</div>'),
  reel2: text('linear-gradient(160deg,#3f6b5c,#16302a)', '#fff', '<div style="padding-top:150px">My 5am<br>bakery shift</div><div style="font-size:420px;margin-top:80px">🥐</div>'),
  // Its first line sits where the reported post's headline does: centred, 14% down, ending at 81% of the width.
  slides: text('#edf2ff', '#111', '<div style="font-size:88px;padding-top:128px">#weekendbakes</div><div style="margin-top:36px">5 loaves you<br>can bake for<br><span style="color:#548cff">under $5</span></div><div style="font-size:330px;margin-top:30px">🥖</div>'),
  photo: text('linear-gradient(180deg,#f8d9b8,#d99a63)', '#fff', '<div style="font-size:620px;padding-top:270px">🥧</div>'),
}
const art = await browser.newPage({ viewport: { width: 1080, height: 1350 } })
for (const [name, html] of Object.entries(COVERS)) {
  await art.setContent(html)
  await art.screenshot({ path: `${DIR}/covers/${name}.png` })
  execFileSync('npx', ['wrangler', 'r2', 'object', 'put', `glendy-media/ge87/${name}.png`, '--file', `${DIR}/covers/${name}.png`, '--content-type', 'image/png', '--local', '--persist-to', STATE], { stdio: 'ignore' })
}
const release = join(mkdtempSync(join(tmpdir(), 'ge87-')), '2026-01-01-ge87.md')
writeFileSync(release, '---\ntitle: Mock\ndate: 2026-01-01\nversion: v0.1\ncategory: [Editor]\nsummary: A release.\nshortVideoUrl:\nlongVideoUrl:\nprNumbers: [1]\ninApp: true\n---\n- one\n')
execFileSync('npm', ['run', '-s', 'changelog:publish', '--', release, '--persist-to', STATE], { stdio: 'ignore' })

installFakeDevVarsForVerify(BASE)
let log = ''
const server = spawn('npx', ['vite', 'dev', '--port', '3287', '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1' } })
const stop = () => { if (server.exitCode === null) process.kill(-server.pid!); restoreDevVarsAfterVerify(); process.exit() }
process.on('SIGTERM', stop); process.on('SIGINT', stop)
for (const s of [server.stdout!, server.stderr!]) s.on('data', (d: Buffer) => { log += d })
try {
  await until('the local Worker', () => fetch(`${BASE}/login`).then((r) => (r.ok ? true : null), () => null), 180_000)
  const ctx = await browser.newContext({ locale: 'en-US' })
  await signUpAndOnboard(await ctx.newPage(), BASE, () => log, 'Dana Kim')
  await ctx.storageState({ path: `${DIR}/auth.json` })
  await browser.close()
  const [{ uid, bid }] = d1Rows('SELECT u.id AS uid, b.id AS bid FROM user u JOIN brand b ON b.owner_user_id = u.id')
  d1Rows(`INSERT INTO social_account (id, platform, platform_account_id, handle, avatar_key, avatar_updated_at, follower_count, post_count, last_synced_at) VALUES ('ig', 'instagram', 'p-ig', 'dana.studio', 'ge87/avatar.png', 1, 15120, 8, ${Date.now() - 60_000})`)
  d1Rows(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at, created_at) VALUES ('c-ig', '${bid}', 'ig', 'instagram', 'active', 'instagram_basic instagram_manage_insights instagram_content_publish instagram_manage_comments instagram_manage_messages', '${uid}', 0, 1)`)
  let at = Date.UTC(2026, 11, 23, 21)
  const post = (id: string, type: string, cover: string | null, caption: string, m: number[], ms: number | null = null) => {
    at -= 60_000
    d1Rows(`INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, surface, duration_ms, caption, posted_at, cover_key) VALUES ('${id}', 'instagram', 'ig', 'm-${id}', 'https://www.instagram.com/p/${id}/', '${type}', '${type === 'video' ? 'reel' : 'feed'}', ${ms}, '${caption.replaceAll("'", "''")}', ${at}, ${cover ? `'ge87/${cover}.png'` : 'NULL'})`)
    d1Rows(`INSERT INTO post_metric_snapshot (post_id, captured_at, view_count, like_count, comment_count, share_count) VALUES ('${id}', 1, ${m.join(', ')})`)
  }
  const bread = 'Flour, water, salt and time. That is the whole recipe, but the time is the part nobody tells you about.'
  const loaves = 'Comment “LOAF” and I’ll send you the full recipe card 🥖\n\nFive loaves you can bake this weekend for under $5 each. No stand mixer, no bread machine and no starter.\n\nThe list:\n→ No-knead boule\n→ Focaccia\n→ Soda bread'
  post('video', 'video', 'reel', bread, [18600, 333, 22, 48], 42_000)
  post('carousel', 'carousel', 'slides', loaves, [12000, 50, 41, 53])
  post('photo', 'image', 'photo', 'Pumpkin pie season is officially open at the bakery. We start baking at 4am, and the first twelve pies go to whoever is at the door when we open.', [3100, 88, 9, 2])
  post('converted', 'video', 'reel2', 'What a morning at the bakery looks like before we open.', [5800, 34, 3, 0], 48_000)
  post('long', 'video', 'reel2', 'The full 45-minute sourdough class, start to finish.', [7800, 66, 11, 13], 45 * 60_000)
  post('carousel-short', 'carousel', 'slides', 'Under $5.', [900, 12, 1, 0])
  post('carousel-bare', 'carousel', null, loaves, [900, 12, 1, 0])
  post('video-2', 'video', 'reel', bread, [900, 12, 1, 0], 30_000)
  d1Rows(`INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('cv', '${bid}', 'converted', '${uid}', 'ready')`)
  console.log('READY')
} catch (e) { console.error(e, log.slice(-3000)); stop() }
