// Uploads a video and publishes it as an external MCP client, over real JSON-RPC against a fresh local Worker (port 3151,
// VERIFY_PORT to change), with the real ffmpeg container (Docker must run) and the fake Meta and TikTok servers. A 26 MiB
// video goes up in two parts with the returned uploadCommand, then posts now to Instagram (trial Reel, cover from
// Uploads) and Facebook, and later on a cron sweep. A second video comes from a public URL, which the Worker downloads
// from the internet: its URL guard allows no local host. TikTok stays pending_review until TIKTOK_DIRECT_POST_AUDITED is
// true, then posts. The platforms must receive the file byte for byte. Screenshots and a recording of the calendar go to
// VERIFY_MEDIA. The fakes listen on 3151 + 1 to 4, beside a verify:flow run on their usual ports.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { chromium } from 'playwright-core'

const PORT = process.env.VERIFY_PORT ?? '3151'
process.env.FAKE_PORT_BASE ??= PORT
Object.assign(process.env, { BILLING_ENABLED: 'true' })
const { FAKE_META_PORT, FAKE_META_POSTS, FAKE_INSTAGRAM_ACCOUNTS, FAKE_PAGES, startFakeMeta } = await import('./fake-meta.ts')
const { FAKE_TIKTOK_PORT, FAKE_TIKTOK_POSTS, startFakeTiktok } = await import('./fake-tiktok.ts')
const { FAKE_APIFY_PORT } = await import('./fake-apify.ts')
const { codeSentTo, d1Rows, hydrated, r2Keys, r2Object, submitWhenTurnstileReady, until } = await import('./verify-harness.ts')
const { installFakeDevVarsForVerify } = await import('./verify-fake-dev-vars.ts')
const { startMcpWorker } = await import('./verify-mcp-worker.ts')
const { FREE_WEEKLY_MCP_LIMIT } = await import('../src/lib/billing.ts')
const { importKeyring, seal } = await import('../src/server/social/seal.ts')

const OUT = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-video-${Date.now()}`)
mkdirSync(OUT, { recursive: true })
let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 600)}`}`)
  checks++
  console.log(`✓ ${what}`)
}

// A real MP4 over one 25 MiB part: the talking fixture with a trailing "free" box of random bytes, which players skip.
const padding = randomBytes(26 * 1024 ** 2)
padding.writeUInt32BE(padding.length, 0)
padding.write('free', 4)
const video = Buffer.concat([readFileSync('scripts/fixtures/talking.mp4'), padding])
const videoPath = join(OUT, "dana's clip.mp4")
writeFileSync(videoPath, video)
const fakeVideoPath = join(OUT, 'not-a-video.mp4')
writeFileSync(fakeVideoPath, '%PDF-1.7 renamed to .mp4')
const PUBLIC_VIDEO = 'https://media.w3.org/2010/05/sintel/trailer_hd.mp4'
const coverPath = '.wrangler/starter-styles/scrapbook-editorial/v3/slide-02.jpg'

const BASE = `http://localhost:${PORT}`
installFakeDevVarsForVerify(BASE)
const setVars = (changes: Record<string, string>) =>
  writeFileSync('.dev.vars', Object.entries(changes).reduce((s, [k, v]) => s.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`), readFileSync('.dev.vars', 'utf8')), { mode: 0o600 })
const origin = (port: number) => `http://localhost:${port}`
setVars({
  TIKTOK_AUTH_ORIGIN: origin(FAKE_TIKTOK_PORT), TIKTOK_API_ORIGIN: origin(FAKE_TIKTOK_PORT),
  META_AUTH_ORIGIN: origin(FAKE_META_PORT), META_GRAPH_ORIGIN: origin(FAKE_META_PORT),
  APIFY_API_ORIGIN: origin(FAKE_APIFY_PORT),
  TIKTOK_DIRECT_POST_AUDITED: 'false',
})
const keyring = await importKeyring(String(parseEnv(readFileSync('.dev.vars', 'utf8')).TOKEN_ENCRYPTION_KEY))

const fakes = [await startFakeMeta(), await startFakeTiktok()]
const w = await startMcpWorker(PORT, 'vv')

/** Signs in at a fake platform, as Glendy's connect flow does, and returns the token it issues. */
async function fakeToken(decide: string, exchange: (code: string) => Promise<Response>) {
  const back = (await fetch(`${decide}&redirect_uri=${encodeURIComponent('http://localhost/cb')}&state=s`, { redirect: 'manual' })).headers.get('location')
  const answer = (await (await exchange(new URL(String(back)).searchParams.get('code') ?? '')).json()) as { access_token: string }
  return answer.access_token
}
const metaToken = (asset: string) =>
  fakeToken(`${origin(FAKE_META_PORT)}/__fake/decide?${asset}`, (code) => fetch(`${origin(FAKE_META_PORT)}/oauth/access_token?${new URLSearchParams({ code, client_id: 'a', client_secret: 'b', redirect_uri: 'c' })}`))
const tiktokToken = () =>
  fakeToken(`${origin(FAKE_TIKTOK_PORT)}/__fake/decide?account=dana&scope=user.info.basic&scope=video.publish`, (code) =>
    fetch(`${origin(FAKE_TIKTOK_PORT)}/v2/oauth/token/`, { method: 'POST', body: new URLSearchParams({ code, client_key: 'a', client_secret: 'b', grant_type: 'authorization_code' }) }))

async function connect(id: string, platform: string, accountId: string, handle: string, scopes: string, token: string) {
  d1Rows(`INSERT INTO social_account (id, platform, platform_account_id, handle, last_synced_at) VALUES ('${id}', '${platform}', '${accountId}', '${handle}', ${Date.now()})`)
  d1Rows(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES ('${id}_c', 'vv_b1', '${id}', '${platform}', 'active', '${scopes}', 'vv_u1', 0)`)
  d1Rows(`INSERT INTO connection_token (connection_id, access_token, access_expires_at, issued_at) VALUES ('${id}_c', '${await seal(keyring, token, `${id}_c:access`)}', ${platform === 'tiktok' ? Date.now() + 86_400_000 : 'NULL'}, ${Date.now()})`)
}

type Slot = { uploadToken: string; partUrl: string; partCount: number; uploadCommand: string }
type Posted = { postId: string; posts: { accountId: string; ok: boolean; status?: string; error?: string }[] }
const request = async (path: string, contentType: string, size = statSync(path).size) => {
  const out = await w.call('request_media_upload', { files: [{ fileName: path, contentType, size }] })
  return { isError: out.isError, error: out.error, slot: (out.uploads as Slot[] | undefined)?.[0] as Slot, curlExample: out.curlExample as string }
}
const finalize = async (uploadToken: string, user: 1 | 2 = 1) => ((await w.call('finalize_media_upload', { uploadTokens: [uploadToken] }, user)).results as Record<string, unknown>[])?.[0]
const shell = (command: string) => spawnSync('sh', ['-c', command], { encoding: 'utf8' })
const put = async (url: string, body: Buffer) => (await fetch(url, { method: 'PUT', body: new Uint8Array(body) })).status
const settled = (postId: string) =>
  until(`post ${postId} to publish`, () => {
    const jobs = d1Rows(`SELECT social_account_id AS account, status, error_code AS error FROM publish_job WHERE post_id = '${postId}' ORDER BY social_account_id`)
    return jobs.every((j) => ['published', 'failed'].includes(String(j.status))) ? jobs : null
  }, 60_000)
const freeCalls = () => Number(d1Rows(`SELECT coalesce(sum(call_count), 0) AS n FROM agent_call_free_weekly_usage WHERE user_id = 'vv_u1'`)[0].n)

try {
  d1Rows(`INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('vv_u1', 'Dana', 'creator', 1)`)
  const { studio } = FAKE_INSTAGRAM_ACCOUNTS
  const { bakery } = FAKE_PAGES
  await connect('vv_ig', 'instagram', studio.id, studio.username, 'instagram_basic instagram_content_publish', await metaToken('instagram=studio'))
  await connect('vv_fb', 'facebook', bakery.id, bakery.username, 'pages_show_list pages_manage_posts', await metaToken('page=bakery'))
  await connect('vv_tt', 'tiktok', 'union-dana', 'dana.cooks', 'user.info.basic video.publish', await tiktokToken())

  console.log('\nUpload')
  const { slot } = await request(videoPath, 'video/mp4')
  expect(slot.partCount === 2 && !JSON.stringify(slot).includes('undefined'), `request_media_upload: ${(video.length / 1024 ** 2).toFixed(1)} MiB in 2 parts, ${slot.uploadCommand.length} characters of command`)
  const part = (n: number, url = slot.partUrl) => url.replace('{partNumber}', String(n))
  expect((await put(part(1, slot.partUrl.replace(/sig=[^&]+/, 'sig=AAAA')), video.subarray(0, 10))) === 403, 'a forged signature: 403')
  expect((await put(part(3), video.subarray(0, 10))) === 400 && (await put(part(1), video.subarray(0, 10))) === 400, 'a part that does not exist, or of the wrong size: 400')
  const early = await finalize(slot.uploadToken)
  expect(early.error === 'not_uploaded' && String(early.missingParts) === '1,2', 'finalize before the upload: not_uploaded, naming parts 1 and 2')
  const ran = shell(slot.uploadCommand)
  expect(ran.status === 0, 'the returned uploadCommand uploads the file as given', ran.stderr)
  await finalize(slot.uploadToken, 2)
  expect(d1Rows(`SELECT status FROM media WHERE id = '${slot.uploadToken}'`)[0].status === 'uploading', "another user can't finalize it")
  const done = await finalize(slot.uploadToken)
  expect(done.ok === true && done.mediaId === slot.uploadToken && Math.abs(Number(done.durationMs) - 17_000) < 1000 && done.width === 320 && done.height === 568, 'finalize_media_upload: ready, 17 s and 320 × 568 as the container read it', done)
  expect(r2Object(`brands/vv_b1/media/${slot.uploadToken}`).equals(video), 'the stored file is the local file, byte for byte')
  expect(r2Keys(`brands/vv_b1/media/${slot.uploadToken}.poster`).length === 1 && r2Keys(`staging/vv_b1/${slot.uploadToken}`).length === 0, 'it has a poster, and no part markers are left')
  expect(JSON.stringify(await finalize(slot.uploadToken)) === JSON.stringify(done), 'finalizing again returns the same')
  const pdf = (await request(fakeVideoPath, 'video/mp4')).slot
  shell(pdf.uploadCommand)
  expect((await finalize(pdf.uploadToken)).error === 'invalid_video', 'a PDF renamed to .mp4: invalid_video')
  expect((await request(videoPath, 'video/mp4', 1024 ** 3 + 1)).error === 'invalid_input' && (await request(coverPath, 'image/jpeg', 11 * 1024 ** 2)).error === 'invalid_input', 'a video over 1 GiB and an image over 10 MiB: invalid_input')
  const image = await request(coverPath, 'image/jpeg')
  shell(image.curlExample)
  const uploadId = String((await finalize(image.slot.uploadToken)).uploadId)
  expect(uploadId.startsWith('as_'), 'an image still joins Uploads, for the cover')

  console.log('\nPost now')
  const mediaIds = [slot.uploadToken]
  const targets = (await w.call('list_post_targets', { mediaIds })).targets as { accountId: string; blocked: string | null; format: string }[]
  expect(targets.map((t) => `${t.accountId} ${t.format} ${t.blocked}`).join() === 'vv_ig reel null,vv_fb reel null,vv_tt video pending_review', 'list_post_targets: a Reel on Instagram and Facebook; TikTok pending_review', targets)
  const now = (await w.call('schedule_post', {
    mediaIds, batchId: '11111111-1111-4111-8111-111111111111', caption: 'Posted now over MCP',
    targets: [{ accountId: 'vv_ig', settings: { cover: { kind: 'image', mediaId: uploadId }, trial: { shareIfGood: true } } }, { accountId: 'vv_fb', caption: 'Posted now on the Page' }],
  })) as unknown as Posted
  expect(now.posts.length === 2 && now.posts.every((p) => p.ok), 'schedule_post without a time: accepted for both accounts', now)
  const jobs = await settled(now.postId)
  expect(jobs.every((j) => j.status === 'published'), 'both posts are published', jobs)
  const [reel, page] = ['instagram_reel', 'page_reel'].map((kind) => FAKE_META_POSTS.find((p) => p.kind === kind))
  expect(reel?.bytes.equals(video) === true && page?.bytes.equals(video) === true, 'Instagram and Facebook received the file byte for byte')
  expect(reel?.caption === 'Posted now over MCP' && page?.caption === 'Posted now on the Page', 'each with its own caption')
  expect(reel?.reel?.cover?.contentType === 'image/jpeg' && Boolean(reel.reel.trialParams), 'Instagram got the cover from Uploads, as a trial Reel', reel?.reel?.trialParams)
  const again = (await w.call('schedule_post', { mediaIds, batchId: '11111111-1111-4111-8111-111111111111', caption: 'Posted now over MCP', targets: [{ accountId: 'vv_ig' }, { accountId: 'vv_fb' }] })) as unknown as Posted
  expect(again.postId === now.postId && FAKE_META_POSTS.length === 2, 'the same batchId again: the same post, nothing posted twice')
  const refused = (await w.call('schedule_post', { mediaIds, caption: 'x', targets: [{ accountId: 'vv_tt' }] })) as unknown as Posted
  expect(refused.posts[0].error === 'pending_review' && FAKE_TIKTOK_POSTS.length === 0, 'TikTok: pending_review, and nothing reached it')

  console.log('\nFrom a public URL')
  const linked = await w.call('request_media_upload', { videoUrls: [PUBLIC_VIDEO, 'https://media.w3.org/2010/05/sintel/no-such-file.mp4', 'https://www.w3.org/'] })
  const tokens = (linked.uploads as { sourceUrl: string; uploadToken: string }[]).map((u) => u.uploadToken)
  expect(linked.ok === true && tokens.length === 3, 'request_media_upload with three videoUrls: three tokens, nothing to send')
  const downloaded = await until('the downloads to finish', async () => {
    const results = (await w.call('finalize_media_upload', { uploadTokens: tokens })).results as Record<string, unknown>[]
    return results.some((r) => r.error === 'in_progress') ? null : results
  }, 180_000)
  expect(downloaded[0].ok === true && downloaded[0].mediaId === tokens[0] && downloaded[0].width === 1920 && downloaded[0].height === 1080 && Number(downloaded[0].durationMs) > 50_000, 'the video is ready, with its length and size', downloaded[0])
  const original = Buffer.from(await (await fetch(PUBLIC_VIDEO)).arrayBuffer())
  expect(r2Object(`brands/vv_b1/media/${tokens[0]}`).equals(original), `the stored file is the public file, byte for byte (${(original.length / 1024 ** 2).toFixed(1)} MiB)`)
  expect(downloaded[1].error === 'fetch_failed' && downloaded[2].error === 'invalid_video', 'a dead link: fetch_failed; a web page: invalid_video', downloaded.slice(1))
  const local = await w.call('request_media_upload', { videoUrls: [`${BASE}/clip.mp4`] })
  expect(local.isError && local.error === 'blocked_url', 'a local address: blocked_url')
  const fromUrl = (await w.call('schedule_post', { mediaIds: [tokens[0]], caption: 'From a public link over MCP', targets: [{ accountId: 'vv_ig' }] })) as unknown as Posted
  expect((await settled(fromUrl.postId))[0].status === 'published' && FAKE_META_POSTS[2]?.bytes.equals(original) === true, 'Instagram received the public file byte for byte')

  console.log('\nPost later')
  const at = new Date(Date.now() + 3 * 86_400_000).toISOString()
  const later = (await w.call('schedule_post', { mediaIds, scheduledAt: at, caption: 'Scheduled over MCP', targets: [{ accountId: 'vv_ig', settings: { cover: { kind: 'frame', ms: 2000 } } }, { accountId: 'vv_fb' }] })) as unknown as Posted
  expect(later.posts.every((p) => p.status === 'scheduled'), 'schedule_post at a time: scheduled on both accounts', later)
  const sweep = () => fetch(`${BASE}/cdn-cgi/local/scheduled?cron=${encodeURIComponent('*/5 * * * *')}`).then((r) => r.status)
  await sweep()
  const listed = (await w.call('list_posts', { brandId: 'vv_b1', statuses: ['scheduled'] })).posts as { id: string }[]
  expect(listed.map((p) => p.id).join() === later.postId && FAKE_META_POSTS.length === 3, 'a sweep before its time posts nothing; list_posts by brand still shows it scheduled')

  console.log('\nThe calendar')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const size = { width: 1280, height: 900 }
    const guest = await browser.newContext({ viewport: size })
    const login = await guest.newPage()
    login.setDefaultTimeout(15_000)
    await login.goto(`${BASE}/login`)
    await hydrated(login, 'button')
    await login.getByRole('button', { name: 'Email me a login code instead' }).click()
    await login.getByLabel('Email').fill('vv-1@example.com')
    const since = w.log().length
    await submitWhenTurnstileReady(login, 'Email me a code')
    await login.getByLabel('Code').fill(await codeSentTo(w.log, 'vv-1@example.com', since))
    await login.getByRole('button', { name: 'Log in', exact: true }).click()
    await login.waitForURL((url) => !url.pathname.startsWith('/login'))
    const context = await browser.newContext({ viewport: size, storageState: await guest.storageState(), recordVideo: { dir: OUT, size } })
    const page = await context.newPage()
    await page.goto(`${BASE}/calendar?view=list`)
    await page.getByText('Scheduled over MCP').first().waitFor()
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: join(OUT, 'calendar-list-scheduled.png') })
    const broken = await page.locator('main img').evaluateAll((images) => images.filter((i) => !(i as HTMLImageElement).naturalWidth).length)
    expect(broken === 0, 'the calendar shows the scheduled video with its poster')

    d1Rows(`UPDATE publish_post SET scheduled_at = ${Date.now() - 60_000} WHERE id = '${later.postId}'`)
    expect((await sweep()) === 200 && (await settled(later.postId)).every((j) => j.status === 'published'), 'once due, the next sweep publishes both')
    const reels = FAKE_META_POSTS.slice(3)
    expect(reels.length === 2 && reels.every((p) => p.bytes.equals(video) && p.caption === 'Scheduled over MCP'), 'both platforms received the file byte for byte')
    expect(reels.find((p) => p.kind === 'instagram_reel')?.reel?.thumbOffset === '2000', 'Instagram got the frame at 2 s as the cover')
    await sweep()
    expect(FAKE_META_POSTS.length === 5, 'another sweep posts nothing more')

    await page.reload()
    await page.getByText('Scheduled over MCP').first().waitFor()
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: join(OUT, 'calendar-list-published.png') })
    await page.getByText('Posted now over MCP').first().click()
    await page.getByRole('dialog').waitFor()
    await page.waitForTimeout(1500)
    await page.screenshot({ path: join(OUT, 'post-sheet.png') })
    await context.close()
    const recording = await page.video()?.path()
    if (recording) renameSync(recording, join(OUT, 'calendar.webm'))
  } finally {
    await browser.close()
  }

  console.log('\nTikTok after its audit')
  setVars({ TIKTOK_DIRECT_POST_AUDITED: 'true' })
  await until('the Worker to restart with the audit flag on', async () => {
    const found = await w.call('list_post_targets', { mediaIds }).catch(() => null)
    return (found?.targets as typeof targets | undefined)?.find((t) => t.accountId === 'vv_tt')?.blocked === null || null
  })
  const settings = { kind: 'video', privacyLevel: 'SELF_ONLY', allowComment: true, disclose: false, yourBrand: false, brandedContent: false, allowDuet: false, allowStitch: false }
  const tiktok = (await w.call('schedule_post', { mediaIds, caption: 'On TikTok over MCP', targets: [{ accountId: 'vv_tt', settings }] })) as unknown as Posted
  expect((await settled(tiktok.postId))[0].status === 'published' && FAKE_TIKTOK_POSTS[0]?.media?.[0].bytes.equals(video) === true, 'with the audit flag on, TikTok gets the video byte for byte')

  console.log('\nOwnership and quota')
  const denied = await w.call('schedule_post', { mediaIds, caption: 'x', targets: [{ accountId: 'vv_ig' }] }, 2)
  expect(denied.isError && denied.error === 'not_found', "another user can't post the video: not_found", denied)
  const before = freeCalls()
  await w.call('list_post_targets', { mediaIds })
  await until('the call to be counted', () => (freeCalls() === before + 1 ? true : null))
  expect(true, 'a call counts against the free calls of the week')
  d1Rows(`UPDATE agent_call_free_weekly_usage SET call_count = ${FREE_WEEKLY_MCP_LIMIT} WHERE user_id = 'vv_u1'`)
  const files = Number(d1Rows('SELECT count(*) AS n FROM media')[0].n)
  const blocked = [await request(videoPath, 'video/mp4'), await w.call('schedule_post', { mediaIds, caption: 'x', targets: [{ accountId: 'vv_ig' }] })]
  expect(blocked.every((r) => r.isError) && Number(d1Rows('SELECT count(*) AS n FROM media')[0].n) === files && FAKE_META_POSTS.length === 5, `past the free calls, uploads and posts are refused: ${String(blocked[0].error)}`)

  console.log(`\nALL PASS: ${checks} checks. Screenshots and recording in ${OUT}`)
} catch (error) {
  writeFileSync(join(OUT, 'server.log'), w.log())
  console.error(`${String(error)}\nserver log: ${join(OUT, 'server.log')}`)
  process.exitCode = 1
} finally {
  w.stop()
  for (const fake of fakes) fake.close()
}
process.exit()
