// Seeds a fictional creator ("Mara", brand "Fern & Field", example.com email) into serve.ts's local state: a 4:5
// carousel through MCP, and a month of Instagram and Facebook posts whose covers are drawn here. Local D1 and R2 only.
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, statSync } from 'node:fs'
import { chromium } from 'playwright-core'

const BASE = 'http://localhost:3977'
const STATE = '.wrangler/verify/run-capture'
const DIR = '.pr-artifacts/capture/covers'
mkdirSync(DIR, { recursive: true })
const wrangler = (...a: string[]) => execFileSync('npx', ['wrangler', ...a, '--local', '--persist-to', STATE], { stdio: ['ignore', 'ignore', 'inherit'] })
const sql = (s: string) => wrangler('d1', 'execute', 'DB', '--command', s)

const C = { cream: '#f6f1e4', forest: '#1f3d2b', clay: '#d9653b', sage: '#b9ccab', sun: '#f2c14e', blush: '#f4d6c6', sky: '#cfe0ea' }
const leaf = (x: number, y: number, rot: number, s: number, fill: string) => `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})"><path d="M0 0 C-46 -60 -46 -150 0 -210 C46 -150 46 -60 0 0 Z" fill="${fill}"/><path d="M0 0 L0 -170" stroke="${C.cream}" stroke-width="5" stroke-opacity="0.45" stroke-linecap="round"/></g>`
const plant = (pot: string, a: string, b: string) => `<svg viewBox="0 0 520 620" width="100%" height="100%">${leaf(260, 400, -62, 1.05, b)}${leaf(260, 400, 62, 1.05, b)}${leaf(260, 400, -34, 1.35, a)}${leaf(260, 400, 34, 1.35, a)}${leaf(260, 400, 0, 1.6, b)}<path d="M130 390 H390 L362 590 Q360 604 344 604 H176 Q160 604 158 590 Z" fill="${pot}"/><rect x="112" y="366" width="296" height="58" rx="16" fill="${pot}"/><rect x="112" y="406" width="296" height="18" fill="#000000" fill-opacity="0.1"/></svg>`
const droop = (pot: string, a: string, b: string) => `<svg viewBox="0 0 520 620" width="100%" height="100%">${leaf(200, 380, -112, 0.95, b)}${leaf(320, 380, 112, 0.95, b)}${leaf(230, 390, -78, 1.05, a)}${leaf(290, 390, 78, 1.05, a)}${leaf(260, 400, -38, 1.1, b)}${leaf(260, 400, 24, 1.15, a)}<path d="M130 390 H390 L362 590 Q360 604 344 604 H176 Q160 604 158 590 Z" fill="${pot}"/><rect x="112" y="366" width="296" height="58" rx="16" fill="${pot}"/><rect x="112" y="406" width="296" height="18" fill="#000000" fill-opacity="0.1"/></svg>`
const drop = (fill: string) => `<svg viewBox="0 0 520 620" width="100%" height="100%"><path d="M260 60 C360 210 430 300 430 400 A170 170 0 0 1 90 400 C90 300 160 210 260 60 Z" fill="${fill}"/><path d="M160 410 A104 104 0 0 0 250 506" stroke="#ffffff" stroke-width="24" stroke-opacity="0.7" stroke-linecap="round" fill="none"/></svg>`
const sun = (fill: string) => `<svg viewBox="0 0 520 620" width="100%" height="100%">${Array.from({ length: 12 }, (_, i) => `<rect x="246" y="76" width="28" height="82" rx="14" fill="${fill}" transform="rotate(${i * 30} 260 320)"/>`).join('')}<circle cx="260" cy="320" r="126" fill="${fill}"/></svg>`

type S = { bg: string; fg: string; accent: string; kicker: string; title: string; body: string; art: string }
const S: Record<string, S> = {
  hook: { bg: C.forest, fg: C.cream, accent: C.sun, kicker: 'PLANT CARE 101', title: '3 signs you’re overwatering', body: 'And how to save the plant this week.', art: plant(C.clay, C.sage, '#8fae83') },
  s1: { bg: C.cream, fg: C.forest, accent: C.clay, kicker: 'SIGN 1', title: 'Yellow leaves, starting low', body: 'Old leaves go first. Let the top inch of soil dry out.', art: plant(C.clay, C.sun, '#e0a92e') },
  s2: { bg: C.blush, fg: C.forest, accent: C.clay, kicker: 'SIGN 2', title: 'Soil that never dries', body: 'Check the drainage hole before you water again.', art: drop('#6fa3bd') },
  s3: { bg: C.sky, fg: C.forest, accent: C.clay, kicker: 'SIGN 3', title: 'Mushy stems at the base', body: 'Trim the soft parts and hold off on water for a week.', art: droop(C.clay, '#7f9a5b', '#66824a') },
  s4: { bg: C.sage, fg: C.forest, accent: C.forest, kicker: 'THE FIX', title: 'Move it to brighter light', body: 'More light means the roots drink faster.', art: sun(C.sun) },
  low: { bg: C.sage, fg: C.forest, accent: C.clay, kicker: 'LOW LIGHT', title: '7 plants for dark rooms', body: '', art: plant(C.forest, '#5d8262', '#3f6549') },
  repot: { bg: C.clay, fg: C.cream, accent: C.sun, kicker: 'HOW TO', title: 'Repot without the mess', body: '', art: plant(C.cream, C.sage, '#8fae83') },
  water: { bg: C.sky, fg: C.forest, accent: C.clay, kicker: 'WATERING', title: 'The one-inch rule', body: '', art: drop('#5b93b1') },
  light: { bg: C.sun, fg: C.forest, accent: C.clay, kicker: 'WINDOWS', title: 'North, south, east or west?', body: '', art: sun(C.clay) },
  winter: { bg: C.forest, fg: C.cream, accent: C.sage, kicker: 'WINTER', title: 'Stop feeding until March', body: '', art: plant(C.sky, C.sage, '#8fae83') },
  gift: { bg: C.blush, fg: C.forest, accent: C.clay, kicker: 'GIFT GUIDE', title: 'Plants that survive the post', body: '', art: plant(C.sun, '#5d8262', '#3f6549') },
}
const slide = (s: S) =>
  `<div style="width:100%;height:100%;position:relative;overflow:hidden;background:${s.bg};color:${s.fg};font-family:DM Sans;text-align:left"><div style="position:absolute;left:84px;top:96px;width:912px"><p style="margin:0;font-size:34px;font-weight:700;letter-spacing:6px;color:${s.accent}">${s.kicker}</p><p style="margin:24px 0 0;font-family:DM Serif Display;font-size:132px;line-height:1.02">${s.title}</p>${s.body ? `<p style="margin:32px 0 0;width:760px;font-size:42px;line-height:1.35;opacity:0.85">${s.body}</p>` : ''}</div><div style="position:absolute;left:300px;top:650px;width:560px;height:668px">${s.art}</div></div>`

const token = `glendy_at_${randomBytes(24).toString('hex')}`
const hash = createHash('sha256').update(token).digest('hex')
const future = Date.now() + 3600_000
sql(`DELETE FROM user WHERE id='u_mara'; DELETE FROM social_account WHERE id IN ('sa_ig','sa_fb'); DELETE FROM mcp_oauth_client WHERE id='cl_seed';`)
sql(`INSERT INTO user (id, name, email, email_verified) VALUES ('u_mara', 'Mara', 'mara@example.com', 1);
INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('u_mara', 'Mara', 'creator', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('b_fern', 'u_mara', 'Fern & Field');
INSERT INTO social_account (id, platform, platform_account_id, handle, display_name, avatar_key, avatar_updated_at, last_synced_at) VALUES
  ('sa_ig', 'instagram', '17840000000000001', 'fernandfield', 'Fern & Field', 'accounts/sa_ig/avatar', 1, 1), ('sa_fb', 'facebook', '1000000000001', NULL, 'Fern & Field', 'accounts/sa_ig/avatar', 1, 1);
INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
  ('sc_ig', 'b_fern', 'sa_ig', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'u_mara', 0), ('sc_fb', 'b_fern', 'sa_fb', 'facebook', 'active', 'pages_show_list pages_manage_posts pages_read_engagement', 'u_mara', 0);
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('cl_seed', 'Seed', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('g_seed', 'u_mara', 'cl_seed', '127.0.0.1:9999', 'mcp', '${BASE}/api/mcp', '${hash}', ${future}, '${hash}r', ${future});`)

const call = async (name: string, args: object) => {
  const res = await fetch(`${BASE}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  const { result } = await res.json()
  if (!result || result.isError) throw new Error(`${name}: ${JSON.stringify(result)}`)
  return result.structuredContent
}
const html = (s: S, name: string) => ({ background: s.bg, layers: [{ type: 'html', name, html: slide(s), x: 0, y: 0, w: 1, h: 1350 / 1080, rotation: 0, opacity: 1 }] })
const id = (await call('create_carousel', { brandId: 'b_fern', title: '3 signs you’re overwatering', aspect: '4:5' })).carousel.id
const first = (await call('get_carousel', { carouselId: id })).slides[0].id
await call('update_frame', { carouselId: id, frameId: first, ...html(S.hook, 'Hook') })
// The Final Carousel's frames in one row, and the versions that weren't picked under them.
const { frameIds } = await call('create_frame', { carouselId: id, frames: ['s1', 's2', 's3', 's4'].map((k, i) => ({ ...html(S[k], k), x: (i + 1) * 1.16, y: 0 })) })
const ALT: Record<string, Partial<S>> = {
  hook: { bg: C.sun, fg: C.forest, accent: C.clay, art: plant(C.cream, '#5d8262', '#3f6549') },
  s1: { bg: C.forest, fg: C.cream, accent: C.sun },
  s2: { bg: C.sky, art: drop('#5b93b1') },
  s3: { bg: C.cream },
  s4: { bg: C.clay, fg: C.cream, accent: C.sun },
}
await call('create_frame', { carouselId: id, frames: Object.entries(ALT).map(([k, alt], i) => ({ ...html({ ...S[k], ...alt }, `${k} option`), x: i * 1.16, y: 1.2 })) })
await call('update_carousel', { carouselId: id, ops: frameIds.map((slideId: string, i: number) => ({ op: 'slide.link', slideId, toIndex: i + 1, swap: false })) })

// Covers and the avatar, drawn by Chrome.
const COVERS = ['hook', 'low', 'repot', 'water', 'light', 'winter', 'gift']
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } })
const draw = async (body: string, path: string) => {
  await page.setContent(`<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400..900&family=DM+Serif+Display&display=block"><body style="margin:0;height:100vh">${body}</body>`, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path, type: 'jpeg', quality: 90 })
}
for (const k of COVERS) await draw(slide(S[k]), `${DIR}/${k}.jpg`)
await page.setViewportSize({ width: 200, height: 200 })
await draw(`<div style="width:200px;height:200px;background:${C.sage};display:flex;justify-content:center"><div style="width:150px;margin-top:14px">${plant(C.clay, C.forest, '#3f6549')}</div></div>`, `${DIR}/avatar.jpg`)
await browser.close()
for (const k of COVERS) wrangler('r2', 'object', 'put', `glendy-media/brands/b_fern/media/m_${k}`, '--file', `${DIR}/${k}.jpg`, '--content-type', 'image/jpeg')
wrangler('r2', 'object', 'put', 'glendy-media/accounts/sa_ig/avatar', '--file', `${DIR}/avatar.jpg`, '--content-type', 'image/jpeg')

// [day of December 2026, hour, cover, caption, accounts]. Past ones are posted, later ones scheduled.
const POSTS: [number, number, string, string, string[]][] = [
  [1, 9, 'light', 'Window light', ['ig', 'fb']], [3, 17, 'water', 'One-inch rule', ['ig']], [7, 9, 'low', 'Dark rooms', ['ig', 'fb']],
  [9, 12, 'repot', 'Easy repotting', ['ig']], [11, 17, 'winter', 'Winter rest', ['ig', 'fb']], [15, 9, 'gift', 'Gift plants', ['ig', 'fb']],
  [17, 12, 'light', 'Grow lights', ['ig']], [21, 9, 'low', 'Snake or ZZ?', ['ig', 'fb']],
  [23, 9, 'hook', 'Overwatering', ['ig', 'fb']], [24, 10, 'gift', 'Last gifts', ['ig']], [28, 9, 'repot', 'Bigger pots', ['ig', 'fb']],
  [30, 17, 'water', 'Holiday water', ['ig', 'fb']], [31, 12, 'winter', 'Winter care', ['ig']],
]
const q = (s: string) => `'${s.replaceAll("'", "''")}'`
const now = Date.now()
const out = COVERS.map((k) => `INSERT INTO media (id, brand_id, uploaded_by_user_id, kind, status, file_name, content_type, size_bytes, width, height) VALUES ('m_${k}', 'b_fern', 'u_mara', 'image', 'ready', '${k}.jpg', 'image/jpeg', ${statSync(`${DIR}/${k}.jpg`).size}, 1080, 1350);`)
POSTS.forEach(([day, hour, cover, caption, to], i) => {
  const at = new Date(2026, 11, day, hour).getTime()
  const posted = at < now
  out.push(`INSERT INTO publish_post (id, brand_id, source, caption, scheduled_at, created_by_user_id, created_at) VALUES ('p_${i}', 'b_fern', 'upload', ${q(caption)}, ${at}, 'u_mara', ${posted ? at : now});`)
  for (const a of to) out.push(
    `INSERT INTO publish_job (id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status, post_id) VALUES ('j_${i}_${a}', 'b_fern', 'sa_${a}', '${a === 'ig' ? 'instagram' : 'facebook'}', 'u_mara', ${q(caption)}, '{}', '${posted ? 'published' : 'scheduled'}', 'p_${i}');`,
    `INSERT INTO publish_job_media (job_id, ordinal, media_id) VALUES ('j_${i}_${a}', 0, 'm_${cover}');`)
})
// The seeding grant goes, so /mcp shows a creator who hasn't connected an agent yet.
sql(`${out.join('\n')}\nDELETE FROM mcp_oauth_client WHERE id='cl_seed'; DELETE FROM agent_call_free_weekly_usage WHERE user_id='u_mara'; DELETE FROM agent_call_weekly_usage;`)
console.log('seeded', id)
