// End-to-end verification for the scheduling tools (list_post_targets, schedule_post, list_posts, reschedule_post,
// cancel_scheduled_post) over real JSON-RPC against a fresh local Worker. The account is a seeded Instagram connection
// with no real tokens, and nothing posts: every post is 40+ days out and cancelled. `--keep` leaves the Worker and the
// fake AI server up (with a Dana login by email code in the server log) for driving the app in a browser.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { freshState } from './verify-state.ts'

const run = Date.now()
const OUT_DIR = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-schedule-${run}`)
const KEEP = process.argv.includes('--keep')
mkdirSync(OUT_DIR, { recursive: true })

const DEV_VARS = '.dev.vars'
const createdDevVars = !existsSync(DEV_VARS)
if (createdDevVars) {
  const secret = randomBytes(32).toString('base64')
  const tokenKey = randomBytes(32).toString('base64')
  const content = readFileSync('.dev.vars.example', 'utf8')
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${secret}`)
    .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${tokenKey}`)
    .replace(/^BETTER_AUTH_URL=.*$/m, 'BETTER_AUTH_URL=http://localhost:3144')
  writeFileSync(DEV_VARS, content, { mode: 0o600 })
}

const devVars = parseEnv(readFileSync(DEV_VARS, 'utf8')) as Record<string, string | undefined>
const authUrl = devVars.BETTER_AUTH_URL?.trim()
if (!authUrl) throw new Error('BETTER_AUTH_URL missing from .dev.vars')
const BASE = new URL(authUrl).origin
const PORT = new URL(authUrl).port || '80'
const MCP_URL = `${BASE}/api/mcp`

const stateDir = (process.env.VERIFY_STATE ??= freshState(run))
console.log(`local state: ${stateDir}`)
console.log(`proof dir:   ${OUT_DIR}`)

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const tok1 = `glendy_at_${randomBytes(24).toString('hex')}`
const tok2 = `glendy_at_${randomBytes(24).toString('hex')}`
const ref1 = `glendy_rt_${randomBytes(24).toString('hex')}`
const ref2 = `glendy_rt_${randomBytes(24).toString('hex')}`
const future = Date.now() + 3600_000

const putR2 = (key: string, file: string, contentType: string) => {
  execFileSync(
    'npx',
    ['wrangler', 'r2', 'object', 'put', `glendy-media/${key}`, '--file', file, '--content-type', contentType, '--local', '--persist-to', stateDir],
    { stdio: 'ignore' },
  )
}



putR2('brands/sch_b1/exports/sch_ex1/00.jpg', 'public/brand/glendy-1024.png', 'image/png')
putR2('brands/sch_b1/exports/sch_ex1/01.jpg', 'public/brand/glendy-1024.png', 'image/png')

const doc = JSON.stringify({ v: 1, title: 'Salt tips', aspect: '4:5', slides: [1, 2].map((n) => ({ id: `sl_slide000${n}`, layers: [] })) })
const seedSql = `
INSERT INTO user (id, name, email, email_verified) VALUES
  ('sch_u1', 'Dana Schedule', 'dana-schedule@example.com', 1),
  ('sch_u2', 'Eve Schedule', 'eve-schedule@example.com', 1);
INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('sch_u1', 'Dana', 'creator', 1), ('sch_u2', 'Eve', 'creator', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('sch_b1', 'sch_u1', 'Dana Studio'), ('sch_b2', 'sch_u2', 'Eve Studio');
INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('sch_ig1', 'instagram', '17841400000009999', 'fake.dana.studio');
INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
  ('sch_c1', 'sch_b1', 'sch_ig1', 'instagram', 'active', 'instagram_basic instagram_content_publish', 'sch_u1', 0);
INSERT INTO brand (id, owner_user_id, name) VALUES ('sch_b3', 'sch_u1', 'Dana Sync');
INSERT INTO social_account (id, platform, platform_account_id, handle, last_synced_at) VALUES
  ('sch_tt1', 'tiktok', 'union-sch-stale', 'fake.dana.stale', NULL), ('sch_tt2', 'tiktok', 'union-sch-fresh', 'fake.dana.fresh', ${Date.now()});
INSERT INTO account_sync (id, social_account_id, trigger, status, posts, started_at, finished_at) VALUES ('sch_sync_tt2', 'sch_tt2', 'refresh', 'complete', 0, ${Date.now()}, ${Date.now()});
INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
  ('sch_c3', 'sch_b3', 'sch_tt1', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'sch_u1', 0),
  ('sch_c4', 'sch_b3', 'sch_tt2', 'tiktok', 'active', 'user.info.basic user.info.profile user.info.stats video.list', 'sch_u1', 0);
INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('sch_yt1', 'youtube', 'UCsch', 'fake.dana.tube');
INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
  ('sch_c5', 'sch_b3', 'sch_yt1', 'youtube', 'active', 'https://www.googleapis.com/auth/youtube.readonly', 'sch_u1', 0);
INSERT INTO account_sync (id, social_account_id, trigger, status, posts, started_at, finished_at) VALUES ('sch_sync_yt1', 'sch_yt1', 'cron', 'complete', 1, 1, 2);
INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, title, duration_ms, posted_at) VALUES
  ('sch_po_tt', 'tiktok', 'sch_tt2', 'sch_v2', 'https://www.tiktok.com/@fake.dana.fresh/video/sch_v2', 'video', 'On TikTok', 48000, 4000),
  ('sch_po_yt', 'youtube', 'sch_yt1', 'sch_yt_v1', 'https://www.youtube.com/watch?v=sch_yt_v1', 'video', 'On YouTube', 48000, 5000);
INSERT INTO post (id, platform, platform_post_id, permalink, media_type, process_status) VALUES ('sch_po1', 'tiktok', 'sch_v1', 'https://www.tiktok.com/@x/video/sch_v1', 'video', 'ready');
INSERT INTO video_conversion (id, brand_id, post_id, created_by_user_id, status) VALUES ('sch_cv1', 'sch_b1', 'sch_po1', 'sch_u1', 'ready');
INSERT INTO carousel (id, conversion_id, brand_id, created_by_user_id, status, title, revision, doc) VALUES
  ('sch_cr1', 'sch_cv1', 'sch_b1', 'sch_u1', 'draft', 'Salt tips', 1, '${doc}');
INSERT INTO carousel_export (id, carousel_id, revision, aspect, status) VALUES ('sch_ex1', 'sch_cr1', 1, '4:5', 'ready');
INSERT INTO carousel_export_image (export_id, ordinal, r2_key, width, height) VALUES
  ('sch_ex1', 0, 'brands/sch_b1/exports/sch_ex1/00.jpg', 1080, 1350), ('sch_ex1', 1, 'brands/sch_b1/exports/sch_ex1/01.jpg', 1080, 1350);
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('sch_client', 'Verify MCP Client', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('sch_g1', 'sch_u1', 'sch_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${sha256(tok1)}', ${future}, '${sha256(ref1)}', ${future}),
  ('sch_g2', 'sch_u2', 'sch_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${sha256(tok2)}', ${future}, '${sha256(ref2)}', ${future});
`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seedSql], { stdio: 'ignore' })

const logFile = join(OUT_DIR, 'server.log')
let serverLog = ''
const servers = [
  spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir } }),
  ...(KEEP ? [spawn('node', ['scripts/fake-ai.ts'], { stdio: 'ignore', detached: true })] : []),
]
for (const s of servers.slice(0, 1)) {
  const add = (d: Buffer) => {
    serverLog += d.toString()
    writeFileSync(logFile, serverLog)
  }
  s.stdout?.on('data', add)
  s.stderr?.on('data', add)
}

let checks = 0
const pass = (msg: string) => {
  checks += 1
  console.log(`✓ ${msg}`)
}

async function waitReady() {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try {
      if ((await fetch(`${BASE}/`)).ok) return
    } catch {
      // still starting
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Dev server on ${BASE} did not become ready:\n${serverLog}`)
}

let id = 0
async function rpc(token: string, method: string, params: Record<string, unknown> = {}) {
  const res = await fetch(MCP_URL, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (await res.json()) as { result: { isError: boolean; structuredContent: Record<string, any> } }
}
const call = async (token: string, name: string, args: Record<string, unknown>) => {
  const { result } = await rpc(token, 'tools/call', { name, arguments: args })
  console.log(`  ${name}(${JSON.stringify(args)}) -> ${JSON.stringify(result.structuredContent).slice(0, 600)}`)
  return result
}
const expect = (cond: unknown, label: string) => {
  if (!cond) throw new Error(`FAILED: ${label}`)
  pass(label)
}

try {
  await waitReady()
  const names = ((await rpc(tok1, 'tools/list')).result as unknown as { tools: { name: string }[] }).tools.map((t) => t.name)
  expect(['list_post_targets', 'schedule_post', 'list_posts', 'reschedule_post', 'cancel_scheduled_post'].every((n) => names.includes(n)), 'tools/list has all five scheduling tools')

  const targets = await call(tok1, 'list_post_targets', { carouselId: 'sch_cr1' })
  expect(!targets.isError && targets.structuredContent.targets[0]?.accountId === 'sch_ig1' && targets.structuredContent.targets[0].captionMax === 2200, 'list_post_targets: the fake Instagram account, carousel format, caption limit 2200')
  expect(targets.structuredContent.targets[0].notices[0]?.code === 'instagram_carousel_no_music', 'list_post_targets: the notice that an Instagram carousel posts without music')

  const at = new Date(Date.now() + 40 * 86_400_000).toISOString()
  const args = { carouselId: 'sch_cr1', batchId: '22222222-2222-4222-8222-222222222222', scheduledAt: at, caption: 'Three tips for better salt', targets: [{ accountId: 'sch_ig1' }] }
  const past = await call(tok1, 'schedule_post', { ...args, scheduledAt: new Date(Date.now() - 86_400_000).toISOString() })
  expect(past.isError && past.structuredContent.error === 'invalid_schedule', 'schedule_post in the past: invalid_schedule')
  const scheduled = await call(tok1, 'schedule_post', args)
  const postId = scheduled.structuredContent.postId as string
  expect(!scheduled.isError && scheduled.structuredContent.posts[0].status === 'scheduled', 'schedule_post: job is scheduled (40 days out)')
  expect(scheduled.structuredContent.posts[0].notices[0]?.code === 'instagram_carousel_no_music', 'schedule_post: the same notice on the Instagram account')
  const again = await call(tok1, 'schedule_post', args)
  expect(again.structuredContent.postId === postId && again.structuredContent.posts[0].jobId === scheduled.structuredContent.posts[0].jobId, 'schedule_post again with the same batchId: same post and job')
  const denied = await call(tok2, 'schedule_post', args)
  expect(denied.isError && denied.structuredContent.error === 'not_found', "another user's schedule_post: not_found")

  const listed = await call(tok1, 'list_posts', { carouselId: 'sch_cr1', statuses: ['scheduled'] })
  expect(listed.structuredContent.posts.length === 1 && listed.structuredContent.posts[0].id === postId, 'list_posts: one scheduled post')

  const later = new Date(Date.now() + 50 * 86_400_000).toISOString()
  const moved = await call(tok1, 'reschedule_post', { postId, scheduledAt: later })
  expect(!moved.isError && new Date(moved.structuredContent.scheduledAt).getTime() === new Date(later).getTime(), 'reschedule_post: moved to 50 days out')
  expect((await call(tok2, 'cancel_scheduled_post', { postId })).structuredContent.error === 'not_found', "another user's cancel_scheduled_post: not_found")

  const canceled = await call(tok1, 'cancel_scheduled_post', { postId })
  expect(canceled.structuredContent.ok === true, 'cancel_scheduled_post: ok')
  const after = await call(tok1, 'list_posts', { carouselId: 'sch_cr1' })
  expect(after.structuredContent.posts.length === 0, 'list_posts after cancel: none left')

  // sync_posts: the same operation and cooldown as Refresh posts on /posts.
  expect(names.includes('sync_posts'), 'tools/list has sync_posts')
  const synced = await call(tok1, 'sync_posts', { brandId: 'sch_b3' })
  const outcomes = (r: typeof synced) => JSON.stringify(Object.fromEntries((r.structuredContent.accounts as { accountId: string; outcome: string }[]).map((a) => [a.accountId, a.outcome])))
  expect(!synced.isError && outcomes(synced) === JSON.stringify({ sch_tt1: 'started', sch_tt2: 'recent' }), 'sync_posts: starts the stale account, and one synced just now is recent')
  const resynced = await call(tok1, 'sync_posts', { brandId: 'sch_b3', accountId: 'sch_tt1' })
  // The token-less sync fails at once, so the second call may already see it failed; either way it is the same instance.
  const [first, second] = [synced, resynced].map((r) => r.structuredContent.accounts.find((a: { accountId: string }) => a.accountId === 'sch_tt1'))
  expect(second.syncId === first.syncId && ['started', 'failed'].includes(second.outcome), "sync_posts again within 5 minutes returns the same ledger row, running or failed")
  expect((await call(tok2, 'sync_posts', { brandId: 'sch_b3' })).structuredContent.error === 'not_found', "another user's sync_posts: not_found")
  // The seeded account has no token, so its sync fails, and list_post_syncs says so instead of running forever.
  const syncId = first.syncId as string
  const settled = async () => (await call(tok1, 'list_post_syncs', { syncIds: [syncId] })).structuredContent.syncs[0] as { status: string; error: string | null } | undefined
  let sync = await settled()
  for (let tries = 0; sync?.status === 'running' && tries < 30; tries++) sync = (await new Promise((r) => setTimeout(r, 1000)), await settled())
  expect(sync?.status === 'failed' && !!sync.error, 'list_post_syncs: the sync of an account without a token ends failed, with an error code from the ledger')
  expect((await call(tok2, 'list_post_syncs', { syncIds: [syncId] })).structuredContent.syncs.length === 0, "list_post_syncs leaves out another user's sync")

  // Google forbids YouTube API access through an agent or MCP server. The brand has a YouTube channel connected, and the agent sees no trace of it.
  const posts = await call(tok1, 'list_convertible_posts', { brandId: 'sch_b3' })
  expect(posts.structuredContent.posts.map((p: { id: string }) => p.id).join() === 'sch_po_tt', 'list_convertible_posts: the TikTok video, and not the newer YouTube one')
  expect((await call(tok1, 'list_convertible_posts', { brandId: 'sch_b3', accountId: 'sch_yt1' })).structuredContent.posts.length === 0, 'list_convertible_posts for the YouTube account: empty')
  expect((await call(tok1, 'sync_posts', { brandId: 'sch_b3', accountId: 'sch_yt1' })).structuredContent.error === 'not_found', 'sync_posts for the YouTube account: not_found')
  expect((await call(tok1, 'list_post_syncs', { syncIds: ['sch_sync_yt1'] })).structuredContent.syncs.length === 0, 'list_post_syncs leaves out a YouTube sync')
  console.log(`PASS: ${checks} checks`)
  if (KEEP) {
    console.log(`kept: ${BASE} (user dana-schedule@example.com, sign in by email code; see ${logFile}); Ctrl-C to stop`)
    await new Promise(() => {})
  }
} finally {
  for (const s of servers)
    if (s.pid)
      try {
        process.kill(-s.pid, 'SIGTERM')
      } catch {
        // already exited
      }
  if (createdDevVars) rmSync(DEV_VARS, { force: true })
}
