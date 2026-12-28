// The video project MCP tools over real JSON-RPC on a fresh local Worker (port 3190, VERIFY_PORT to change), with billing
// on, the real ffmpeg container (Docker must run) and the video-editing flag decided per user by a local PostHog /flags
// stand-in: user 1 has it, user 2 doesn't. As an agent, user 1 creates a video, uploads an asset and two drafts with the
// returned uploadCommand (the first in two parts, stopped between them), comments on a cut that isn't uploaded yet, reads it all back, handles review comments, downloads by URL and deletes. Then the creator opens
// the page in Chrome. Screenshots go to VERIFY_MEDIA. Needs ffmpeg, which makes the footage.
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { codeSentTo, d1Rows, hydrated, r2Keys, r2Object, submitWhenTurnstileReady } from './verify-harness.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'

const TOOLS = [
  'create_video', 'update_video', 'list_videos', 'get_video', 'list_video_assets', 'list_video_drafts',
  'request_video_asset_upload', 'request_video_draft_upload', 'request_video_file_upload', 'finalize_video_upload', 'get_video_file_url', 'delete_video_asset', 'list_video_comments', 'create_video_comment', 'create_video_comment_reply', 'set_video_comment_resolved', 'delete_video_comment',
]
const PORT = process.env.VERIFY_PORT ?? '3190'
const OUT = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-video-projects-${Date.now()}`)
mkdirSync(OUT, { recursive: true })
let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 600)}`}`)
  checks++
  console.log(`✓ ${what}`)
}

/** Six seconds of a moving test picture. `pad` adds a trailing "free" box of random bytes, which players skip. */
function cut(name: string, source: string, size: string, pad = 0) {
  const path = join(OUT, name)
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `${source}=s=${size}:r=24:d=6`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path])
  if (!pad) return path
  const box = randomBytes(pad)
  box.writeUInt32BE(box.length, 0)
  box.write('free', 4)
  writeFileSync(path, Buffer.concat([readFileSync(path), box]))
  return path
}
const v1 = cut("dana's cut 1.mp4", 'smptebars', '1280x720', 26 * 1024 ** 2) // Over PART_BYTES, so it goes up in two parts.
const v2 = cut('cut 2.mp4', 'testsrc2', '720x1280')
const notes = join(OUT, 'shot list.md')
writeFileSync(notes, '# Shot list\n')
const fake = join(OUT, 'not-a-video.mp4')
writeFileSync(fake, '%PDF-1.7 renamed to .mp4')

const posthog = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const raw = (body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body).toString('utf8')
    if (!req.url?.startsWith('/flags')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    const enabled = raw.startsWith('{') && (JSON.parse(raw) as { person_properties?: { email?: string } }).person_properties?.email === 'vp-1@example.com'
    const flag = { key: 'video-editing', enabled, variant: null, reason: { code: 'condition_match', description: 'verify' }, metadata: { id: 1, version: 1, payload: null } }
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ flags: { 'video-editing': flag }, featureFlags: { 'video-editing': enabled }, featureFlagPayloads: {}, errorsWhileComputingFlags: false }))
  })
})
await new Promise<void>((r) => posthog.listen(0, '127.0.0.1', r))
Object.assign(process.env, {
  BILLING_ENABLED: 'true',
  VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_local_flags_only',
  VITE_PUBLIC_POSTHOG_HOST: `http://127.0.0.1:${(posthog.address() as { port: number }).port}`,
})

const w = await startMcpWorker(PORT, 'vp')
type Opened = { type: 'asset' | 'draft'; fileId: string; partUrl: string; partCount: number; uploadCommand: string }
/** Not spawnSync: the /flags stand-in answers from this process while the command runs. Resolves to '' or what went wrong. */
const shell = (command: string) => new Promise<string>((resolve) => execFile('sh', ['-c', command], (error, _out, stderr) => resolve(error ? `${error.message} ${stderr}` : '')))
const put = async (url: string, body: Buffer) => (await fetch(url, { method: 'PUT', body: new Uint8Array(body) })).status
const finalize = ({ type, fileId }: Opened) => w.call('finalize_video_upload', { type, fileId })
const usedCalls = (user: 1 | 2) => Number(d1Rows(`SELECT coalesce(sum(call_count), 0) AS n FROM agent_call_free_weekly_usage WHERE user_id = 'vp_u${user}'`)[0].n)

try {
  console.log('\nThe flag')
  const listed = async (user: 1 | 2) => ((await w.rpc(user, 'tools/list')).result?.tools as { name: string }[]).map((t) => t.name)
  const [on, off] = [await listed(1), await listed(2)]
  expect(on.filter((n) => !off.includes(n)).sort().join() === [...TOOLS].sort().join(), `tools/list: user 1 has the ${TOOLS.length} video tools, and user 2 has every other tool and none of these`, on)
  const hidden = await Promise.all(TOOLS.map((name) => w.rpc(2, 'tools/call', { name, arguments: {} })))
  expect(hidden.every((r, i) => r.error?.message === `Unknown tool: ${TOOLS[i]}`) && usedCalls(2) === 0, 'without the flag, calling any of them is Unknown tool, and not metered')

  console.log('\nThe video')
  const requestId = crypto.randomUUID()
  const made = (await w.call('create_video', { title: 'Launch day vlog', requestId })).video as { id: string; url: string }
  const videoId = made.id
  expect(made.url === `${w.base}/videos/${videoId}`, 'create_video returns the video with its page url', made)
  expect(((await w.call('create_video', { title: 'Launch day vlog', requestId })).video as { id: string }).id === videoId, 'the same requestId again: the same video')
  expect(((await w.call('update_video', { videoId, description: 'Behind the scenes of the launch.' })).video as { description: string }).description.startsWith('Behind'), 'update_video changes the description')

  console.log('\nUploads')
  const sizeOf = (path: string) => readFileSync(path).length
  const asset = (await w.call('request_video_asset_upload', { videoId, fileName: notes, contentType: 'text/markdown', sizeBytes: sizeOf(notes), notes: 'From the agent' })) as unknown as Opened
  const sent = await shell(asset.uploadCommand)
  expect(sent === '', 'the asset goes up with the returned uploadCommand', sent)
  const saved = (await finalize(asset)).asset as { kind: string; fileName: string }
  expect(saved.kind === 'document' && saved.fileName === 'shot list.md', 'finalize_video_upload: a document, under its file name', saved)

  const requestDraft = async (path: string, changeNote: string) =>
    (await w.call('request_video_draft_upload', { videoId, fileName: path, contentType: 'video/mp4', sizeBytes: sizeOf(path), changeNote })) as unknown as Opened
  const first = await requestDraft(v1, 'First cut. Color bars stand in for the intro.')
  const part = (n: number, url = first.partUrl) => url.replace('{partNumber}', String(n))
  expect(first.partCount === 2, 'a 26 MiB draft: two parts')
  expect((await put(part(1, first.partUrl.replace(/sig=[^&]+/, 'sig=AAAA')), Buffer.from('x'))) === 403 && (await put(part(3), Buffer.from('x'))) === 400, 'a forged signature: 403; a part that does not exist: 400')
  const early = await finalize(first)
  expect(early.error === 'not_uploaded' && String(early.missingParts) === '1,2', 'finalized too early: not_uploaded, naming parts 1 and 2', early)
  expect((first as unknown as { versionNumber: number }).versionNumber === 1, 'it is v1 before anything is sent')
  // The upload stops after the first part.
  const half = await shell(first.uploadCommand.replace('for n in 1 2;', 'for n in 1;'))
  const resend = async (opened: Opened, path: string) => (await w.call('request_video_file_upload', { type: opened.type, fileId: opened.fileId, fileName: path, sizeBytes: sizeOf(path) })) as unknown as Opened & { missingParts: number[] }
  const rest = await resend(first, v1)
  expect(half === '' && String(rest.missingParts) === '2' && rest.uploadCommand.includes('for n in 2;'), 'request_video_file_upload goes on with part 2 only', half || rest)
  const ran = await shell(rest.uploadCommand)
  expect(ran === '', 'its uploadCommand runs as given, on a path with a quote and spaces', ran)
  const draft1 = (await finalize(first)).draft as Record<string, unknown>
  expect(draft1.versionNumber === 1 && draft1.durationMs === 6000 && draft1.width === 1280 && draft1.height === 720 && draft1.hasPoster === true, 'it is v1, with the length, size and poster the container read', draft1)
  const key = `brands/vp_b1/videos/${videoId}/drafts/${first.fileId}`
  expect(r2Object(key).equals(readFileSync(v1)), 'the stored draft is the local file, byte for byte')
  expect(((await finalize(first)).draft as Record<string, unknown>).versionNumber === 1, 'finalizing again: still v1')

  const pdf = await requestDraft(fake, 'Vertical, with a tighter ending.')
  await shell(pdf.uploadCommand)
  expect((await finalize(pdf)).error === 'invalid_video', 'a PDF renamed to .mp4: invalid_video')
  const second = await resend(pdf, v2)
  await shell(second.uploadCommand)
  const draft2 = (await finalize(second)).draft as Record<string, unknown>
  expect(draft2.versionNumber === 2 && draft2.parentDraftId === first.fileId && draft2.width === 720 && draft2.height === 1280 && draft2.fileName === 'cut 2.mp4', 'the right file takes its place: v2, after v1', draft2)

  console.log('\nReading it back')
  const all = await w.call('get_video', { videoId })
  const drafts = (await w.call('list_video_drafts', { videoId })).drafts as { versionNumber: number | null }[]
  const assets = (await w.call('list_video_assets', { videoId })).assets as { id: string }[]
  expect(drafts.map((d) => d.versionNumber).join() === '2,1' && assets.length === 1, 'the drafts are v2 and v1; and one asset', drafts)
  expect(JSON.stringify([all.assets, all.drafts]) === JSON.stringify([assets, drafts]), 'get_video returns the same two lists')
  const shown = (await w.call('list_videos', {})).videos as { id: string; latestDraft: { versionNumber: number }; assetCount: number }[]
  expect(shown.length === 1 && shown[0].latestDraft.versionNumber === 2 && shown[0].assetCount === 1, 'list_videos shows v2 and one file', shown)
  const link = (await w.call('get_video_file_url', { type: 'draft', fileId: first.fileId })) as unknown as { url: string; posterUrl: string }
  const [file, poster] = await Promise.all([fetch(link.url), fetch(link.posterUrl)])
  expect(Buffer.from(await file.arrayBuffer()).equals(readFileSync(v1)), 'get_video_file_url: the url gives back the original bytes, with no session')
  expect(poster.headers.get('content-type') === 'image/jpeg' && (await poster.arrayBuffer()).byteLength > 1000, 'and posterUrl a JPEG')
  expect((await fetch(link.url.split('?')[0])).status === 404, 'without its signature: 404')

  console.log('\nReview comments')
  type Thread = { id: string; body: string; agent: string | null; timeMs: number | null; versionNumber: number; replies: { body: string; agent: string | null }[] }
  const opened = async (args = {}) => (await w.call('list_video_comments', { videoId, ...args })).comments as Thread[]
  // The creator's own comment, as the page saves it.
  d1Rows(`INSERT INTO video_comment (id, draft_id, author_user_id, body, time_ms) VALUES ('vc_creator', '${second.fileId}', 'vp_u1', 'Hold this frame longer.', 2500)`)
  const [note] = await opened()
  expect(note.timeMs === 2500 && note.versionNumber === 2 && note.agent === null, "list_video_comments: the creator's comment, with its moment and version", note)
  const past = await w.call('create_video_comment', { draftId: second.fileId, body: 'Too late', timeMs: 60_000 })
  expect(past.error === 'past_end' && past.durationMs === 6000, 'a moment after the end: past_end, with the length', past)
  const own = { draftId: second.fileId, body: 'The logo is cropped here.', timeMs: 4000, requestId: crypto.randomUUID() }
  const [once, again] = [await w.call('create_video_comment', own), await w.call('create_video_comment', own)].map((r) => r.thread as Thread)
  expect(once.agent !== null && again.id === once.id && (await opened()).length === 2, "create_video_comment signs as the AI app, once for a retried request", once)
  const thread = (await w.call('create_video_comment_reply', { commentId: note.id, body: 'Held for two more seconds in v3.' })).thread as Thread
  expect(thread.id === note.id && thread.replies.length === 1 && thread.replies[0].agent === once.agent, 'create_video_comment_reply answers in the thread', thread)
  await w.call('set_video_comment_resolved', { commentId: note.id, resolved: true })
  expect((await opened()).map((c) => c.id).join() === once.id && (await opened({ status: 'resolved' })).map((c) => c.id).join() === note.id, 'set_video_comment_resolved takes it off the open ones')
  const counted = (await w.call('get_video', { videoId })).drafts as { versionNumber: number | null; openComments: number }[]
  expect(counted.map((d) => d.openComments).join() === '1,0', 'get_video counts one open comment on v2', counted)
  const foreign = await w.call('create_video_comment_reply', { commentId: note.id, body: 'Hi' }, 2).then(() => 'answered', String)
  expect(foreign.includes('Unknown tool'), 'the user without the flag has no such tool', foreign)

  console.log('\nThe page')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    d1Rows(`INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('vp_u1', 'Dana', 'creator', 1)`)
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' })).newPage()
    page.setDefaultTimeout(15_000)
    await page.goto(`${w.base}/login`)
    await hydrated(page, 'button')
    await page.getByRole('button', { name: 'Email me a login code instead' }).click()
    await page.getByLabel('Email').fill('vp-1@example.com')
    const since = w.log().length
    await submitWhenTurnstileReady(page, 'Email me a code')
    await page.getByLabel('Code').fill(await codeSentTo(w.log, 'vp-1@example.com', since))
    await page.getByRole('button', { name: 'Log in', exact: true }).click()
    await page.waitForURL((url) => !url.pathname.startsWith('/login'))
    await page.goto(made.url)
    await hydrated(page, 'main button')
    await page.getByLabel('Launch day vlog, version 2', { exact: true }).waitFor()
    await page.getByText('Vertical, with a tighter ending.').last().waitFor()
    await page.getByText('shot list.md').waitFor()
    await page.getByRole('region', { name: 'Comments' }).getByText('The logo is cropped here.').waitFor()
    await page.getByRole('button', { name: 'Show 1 resolved' }).click()
    await page.getByText('Held for two more seconds in v3.').waitFor()
    await page.waitForFunction(() => (document.querySelector('section video') as HTMLVideoElement | null)?.readyState)
    await page.screenshot({ path: join(OUT, 'mcp-1-page.png'), fullPage: true })
    expect(true, "the creator's page plays the agent's v2, with its note, the asset, and the agent's comment and reply")
    await page.goto(`${w.base}/videos`)
    await page.waitForFunction(() => (document.querySelector('main a img') as HTMLImageElement | null)?.naturalWidth)
    await page.screenshot({ path: join(OUT, 'mcp-2-list.png') })
    expect(true, 'the list shows the poster the server made')

    console.log('\nA version whose file is still on the computer')
    const local = await requestDraft(v1, 'Shorter intro.')
    const early = await w.call('create_video_comment', { draftId: local.fileId, timeMs: 1000, body: 'Is this the right take?' })
    expect(early.ok === true && (await w.call('get_video_file_url', { type: 'draft', fileId: local.fileId })).error === 'not_uploaded', 'the agent comments on v3 with nothing uploaded')
    await page.goto(made.url)
    await hydrated(page, 'main button')
    await page.getByText('This version’s video isn’t uploaded yet.').waitFor()
    await page.getByLabel('Add a comment').fill('Yes, keep it.')
    await page.getByRole('button', { name: 'Comment', exact: true }).click()
    const list = page.getByRole('region', { name: 'Comments' })
    await list.getByText('Yes, keep it.').waitFor()
    await list.getByText('Is this the right take?').waitFor()
    await page.screenshot({ path: join(OUT, 'mcp-3-not-uploaded.png'), fullPage: true })
    expect((await page.getByLabel('At 0:00').count()) === 0 && (await page.getByRole('link', { name: 'Download dana' }).count()) === 0, 'so does the creator on the page, which has no player, no moment to pin and no download')
    const late = await shell(local.uploadCommand)
    const arrived = (await finalize(local)).draft as Record<string, unknown>
    expect(late === '' && arrived.versionNumber === 3 && arrived.openComments === 2, 'the file arrives later, and v3 keeps both comments', arrived)
    await page.reload()
    await page.waitForFunction(() => (document.querySelector('section video') as HTMLVideoElement | null)?.readyState)
    await page.getByRole('button', { name: 'Show 0:01 in the player' }).waitFor()
    expect(true, 'the page plays v3 now')
  } finally {
    await browser.close()
  }

  console.log('\nDelete, archive and metering')
  const assetKey = `brands/vp_b1/videos/${videoId}/assets/${asset.fileId}`
  expect(r2Keys(assetKey).length === 1 && (await w.call('delete_video_asset', { assetId: asset.fileId })).ok === true && r2Keys(assetKey).length === 0, 'delete_video_asset removes the file')
  const used = usedCalls(1)
  const gone = await w.call('delete_video_asset', { assetId: asset.fileId })
  expect(gone.error === 'not_found' && String(gone.message).includes('list_videos'), 'again: not_found, saying where ids come from', gone)
  expect(used > 0 && usedCalls(1) === used, `${used} calls count against the free calls of the week, and that refused one doesn't`)
  await w.call('update_video', { videoId, status: 'archived' })
  expect(((await w.call('list_videos', {})).videos as object[]).length === 0 && ((await w.call('list_videos', { status: 'archived' })).videos as object[]).length === 1, 'update_video archives it, and list_videos finds it only as archived')

  console.log(`\nALL PASS: ${checks} checks. Screenshots in ${OUT}`)
} catch (error) {
  writeFileSync(join(OUT, 'server.log'), w.log())
  console.error(`${String(error)}\nserver log: ${join(OUT, 'server.log')}`)
  process.exitCode = 1
} finally {
  w.stop()
  posthog.close()
}
process.exit()
