// The video project MCP tools over real JSON-RPC on a fresh local Worker (port 3190, VERIFY_PORT to change), with billing
// on, the real ffmpeg container (Docker must run) and the video-editing flag decided per user by a local PostHog /flags
// stand-in: user 1 has it, user 2 doesn't. As an agent, user 1 creates a video, uploads assets of each kind and two drafts with the
// returned uploadCommand (the first in two parts, stopped between them), comments on a cut that isn't uploaded yet, reads it all back, handles review comments, downloads by URL and deletes. Then the creator opens
// the page in Chrome, and the review page that request_video_review serves on localhost. Screenshots go to VERIFY_MEDIA. Needs ffmpeg, which makes the footage.
import { execFile, execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { chromium, type Page } from 'playwright-core'
import { codeSentTo, d1Rows, emailTo, hydrated, pickOption, r2Keys, r2Object, submitWhenTurnstileReady } from './verify-harness.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'

const TOOLS = [
  'create_video', 'update_video', 'list_videos', 'get_video', 'create_video_thumbnail', 'list_video_assets', 'list_video_drafts',
  'request_video_asset_upload', 'request_video_draft_upload', 'request_video_file_upload', 'finalize_video_upload', 'get_video_file_url', 'request_video_review', 'delete_video_asset', 'list_video_comments', 'create_video_comment', 'create_video_comment_reply', 'request_video_comment_attachments', 'set_video_comment_resolved', 'delete_video_comment',
  'get_video_sharing', 'update_video_sharing', 'replace_video_link', 'add_video_people', 'remove_video_person', 'decline_video_access',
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
const voice = join(OUT, 'voice over.wav')
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', voice])
const photo = join(OUT, 'thumbnail.jpg')
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', v2, '-frames:v', '1', photo])
const still = join(OUT, 'after 0:03.png')
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '3', '-i', v2, '-frames:v', '1', still])
const change = join(OUT, 'the change.mp4')
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', v2, '-i', voice, '-t', '2', '-c:a', 'aac', change])
const grade = join(OUT, 'grade.cube')
writeFileSync(grade, 'LUT_3D_SIZE 2\n')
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
type Opened = { type: 'asset' | 'draft' | 'attachment'; fileId: string; partUrl: string; partCount: number; uploadCommand: string }
/** Not spawnSync: the /flags stand-in answers from this process while the command runs. Resolves to '' or what went wrong. */
const shell = (command: string) => new Promise<string>((resolve) => execFile('sh', ['-c', command], (error, _out, stderr) => resolve(error ? `${error.message} ${stderr}` : '')))
/** Opens one of the tabs beside the player. */
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) }).click()
/** The home folder of the agent's computer, where the review page's server keeps its files. */
const HOME = mkdtempSync(join(tmpdir(), 'glendy-review-'))
const run = (command: string) => new Promise<string>((resolve, reject) => execFile('sh', ['-c', command], { env: { ...process.env, HOME } }, (error, out) => (error ? reject(error) : resolve(out.trim()))))
const put = async (url: string, body: Buffer) => (await fetch(url, { method: 'PUT', body: new Uint8Array(body) })).status
const finalize = ({ type, fileId }: Opened) => w.call('finalize_video_upload', { type, fileId })
/** Stops the review servers this script started. */
function stopReviews() {
  const dir = join(HOME, '.glendy', 'reviews')
  if (existsSync(dir)) for (const id of readdirSync(dir)) try { process.kill((JSON.parse(readFileSync(join(dir, id, 'server'), 'utf8')) as { pid: number }).pid) } catch { /* already stopped */ }
}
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

  // Assets of each kind. The footage is as large as v1, and its upload stops after the first part too.
  for (const [path, contentType, kind] of [[v1, 'video/mp4', 'raw_footage'], [photo, 'image/jpeg', 'image'], [voice, 'audio/wav', 'audio']]) {
    const file = (await w.call('request_video_asset_upload', { videoId, fileName: path, contentType, sizeBytes: sizeOf(path) })) as unknown as Opened
    let command = file.uploadCommand
    if (file.partCount > 1) {
      await shell(command.replace('for n in 1 2;', 'for n in 1;'))
      const left = await resend(file, path)
      expect(String((await finalize(file)).missingParts) === '2' && String(left.missingParts) === '2', 'footage of 26 MiB whose upload stopped after part 1: part 2 is missing', left)
      command = left.uploadCommand
    }
    const problem = await shell(command)
    const done = (await finalize(file)).asset as { kind: string; status: string }
    const { url } = (await w.call('get_video_file_url', { type: 'asset', fileId: file.fileId })) as unknown as { url: string }
    const back = Buffer.from(await (await fetch(url)).arrayBuffer())
    expect(!problem && done.kind === kind && done.status === 'ready' && back.equals(readFileSync(path)), `an asset, ${contentType}: ready as ${kind}, and its url gives back the original bytes`, problem || done)
    await w.call('delete_video_asset', { assetId: file.fileId })
  }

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
  const newer = (await w.call('get_video_file_url', { type: 'draft', fileId: second.fileId })) as unknown as { url: string }
  expect(Buffer.from(await (await fetch(newer.url)).arrayBuffer()).equals(readFileSync(v2)), "and v2's url gives back v2's")
  expect(poster.headers.get('content-type') === 'image/jpeg' && (await poster.arrayBuffer()).byteLength > 1000, 'and posterUrl a JPEG')
  expect((await fetch(link.url.split('?')[0])).status === 404, 'without its signature: 404')

  console.log('\nSharing')
  type Sharing = { url: string; access: string; people: { email: string; role: string }[]; requests: { email: string; name: string; message: string | null }[] }
  const sharing = async (tool: string, args: object = {}) => (await w.call(tool, { videoId, ...args })).sharing as Sharing
  const start = await sharing('get_video_sharing')
  /** What someone with the link and no session gets of a draft. */
  const guest = (id: string, { url }: Sharing, rest = '') => fetch(`${w.base}/api/video-files/draft/${id}${rest}${rest.includes('?') ? '&' : '?'}link=${new URL(url).searchParams.get('link')}`)
  expect(start.access === 'team' && start.people.length === 0 && (await guest(second.fileId, start)).status === 404, 'get_video_sharing: a video starts as team only, and its link gives a stranger 404', start.access)
  const mailed = w.log().length
  const invited = await sharing('add_video_people', { emails: ['Priya@example.com'], role: 'view', message: 'Is the ending right?' })
  const mail = await emailTo(w.log, 'priya@example.com', '.* shared “Launch day vlog” with you', mailed)
  expect(mail.includes(invited.url) && mail.includes('Is the ending right?') && mail.includes('vp-1@example.com'), "add_video_people emails the link, with the user's message and address", mail)
  expect(invited.access === 'invited' && invited.people[0].email === 'priya@example.com' && (await guest(second.fileId, invited)).status === 404, 'add_video_people: the video is for invited people now, and still not for a stranger', invited.people)
  const anyone = await sharing('update_video_sharing', { access: 'link' })
  const [cutFile, range, earlier, posterFile, download] = await Promise.all([
    guest(second.fileId, anyone),
    fetch(`${w.base}/api/video-files/draft/${second.fileId}?link=${new URL(anyone.url).searchParams.get('link')}`, { headers: { range: 'bytes=0-99' } }),
    guest(first.fileId, anyone),
    guest(second.fileId, anyone, '/poster'),
    guest(second.fileId, anyone, '?download=1'),
  ])
  expect(Buffer.from(await cutFile.arrayBuffer()).equals(readFileSync(v2)) && cutFile.headers.get('cache-control') === 'private, no-store' && range.status === 206 && posterFile.status === 200, 'update_video_sharing access link: anyone with the link gets the newest cut and its poster, with Range, and keeps no copy')
  expect(earlier.status === 404 && download.status === 404 && (await guest(asset.fileId, anyone)).status === 404, 'but not the version before it, a download, or an asset', [earlier.status, download.status])
  await sharing('update_video_sharing', { showEarlierVersions: true, allowDownload: true })
  const taken = await guest(first.fileId, anyone, '?download=1')
  expect(taken.status === 200 && String(taken.headers.get('content-disposition')).includes('Launch day vlog v1.mp4'), "until the team allows both, and the download has the video's title", taken.headers.get('content-disposition'))
  const replaced = await sharing('replace_video_link')
  expect((await guest(second.fileId, anyone)).status === 404 && (await guest(second.fileId, replaced)).status === 200, 'replace_video_link: the old link is dead, and the new one works')
  await sharing('update_video_sharing', { offAt: 'now' })
  const turnedOff = (await guest(second.fileId, replaced)).status
  d1Rows(`INSERT INTO user (id, name, email, email_verified) VALUES ('jo', 'Jo K.', 'jo@example.com', 1)`)
  d1Rows(`INSERT INTO video_access_request (video_id, user_id, message) VALUES ('${videoId}', 'jo', 'I edit the sponsor cut.')`)
  const last = await sharing('remove_video_person', { email: 'priya@example.com' })
  expect(turnedOff === 404 && last.people.length === 0, 'offAt now turns the link off, and remove_video_person takes the person off the list')
  const declined = await sharing('decline_video_access', { email: 'jo@example.com' })
  expect(last.requests[0]?.name === 'Jo K.' && last.requests[0].message === 'I edit the sponsor cut.' && declined.requests.length === 0, 'the agent sees who asks for access, and decline_video_access says no', last.requests)

  console.log('\nReview comments')
  type Thread = { id: string; body: string; agent: string | null; timeMs: number | null; versionNumber: number; replies: { body: string; agent: string | null; attachments: { id: string; status: string }[] }[] }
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
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', recordVideo: { dir: join(OUT, 'raw'), size: { width: 1280, height: 900 } } })).newPage()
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
    await page.getByRole('region', { name: 'Comments' }).getByText('The logo is cropped here.').waitFor()
    await page.getByRole('button', { name: 'Show 1 resolved' }).click()
    await page.getByText('Held for two more seconds in v3.').waitFor()
    await page.waitForFunction(() => (document.querySelector('section video') as HTMLVideoElement | null)?.readyState)
    await page.screenshot({ path: join(OUT, 'mcp-1-page.png'), fullPage: true })
    await tab(page, 'Files')
    await page.getByRole('button', { name: 'Open shot list.md' }).waitFor()
    expect(true, "the creator's page plays the agent's v2, with its note, the asset, and the agent's comment and reply")
    await page.goto(`${w.base}/videos`)
    await page.waitForFunction(() => (document.querySelector('main a img') as HTMLImageElement | null)?.naturalWidth)
    await page.screenshot({ path: join(OUT, 'mcp-2-list.png') })
    expect(true, 'the list shows the poster the server made')

    console.log('\nThe Share window')
    await page.goto(made.url)
    await hydrated(page, 'main button')
    const share = page.getByRole('dialog')
    const button = (name: string) => share.getByRole('button', { name, exact: true })
    const shareShot = (name: string) => page.screenshot({ path: join(OUT, `share-${name}.png`) })
    const shared = () => d1Rows(`SELECT access, off_at, allow_download, show_earlier_versions, token FROM video_share WHERE video_id = '${videoId}'`)[0] as { access: string; off_at: number | null; allow_download: number; show_earlier_versions: number; token: string }
    const saysHere = (words: string) => share.getByText(words).first().waitFor()
    const settled = async (what: string, done: () => boolean) => {
      for (let i = 0; i < 50 && !done(); i++) await page.waitForTimeout(100)
      expect(done(), what, shared())
    }
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await saysHere('This link is off.')
    await shareShot('1-off')
    const wasOpenTo = shared().access
    d1Rows(`UPDATE video_share SET access = 'link', updated_at = updated_at + 1 WHERE video_id = '${videoId}'`)
    await button('Turn it back on').click()
    await saysHere('Someone else changed the sharing')
    expect(shared().off_at !== null, 'a window left open does not turn on a link that a teammate opened to anyone, and shows that')
    d1Rows(`UPDATE video_share SET access = '${wasOpenTo}' WHERE video_id = '${videoId}'`)
    await button('Close').click()
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await button('Turn it back on').click()
    await share.getByLabel('Add people by email').waitFor()
    expect(shared().off_at === null, 'Share says that the link is off, and turns it back on')
    await pickOption(share, 'Link access', 'Team only')
    await settled('Link access: team only', () => shared().access === 'team')
    await share.getByLabel('Add people by email').fill('priya@example')
    await button('Send invite').click()
    await saysHere('Check this address: priya@example')
    await share.getByLabel('Message (optional)').fill('For someone else')
    await button('Cancel').click()
    await share.getByLabel('Add people by email').fill('Priya@example.com, vp-1@example.com')
    await share.getByLabel('Add people by email').press('Enter')
    await page.keyboard.type('Anything off in the new intro?')
    await shareShot('2-invite')
    expect((await share.getByLabel('Message (optional)').inputValue()) === 'Anything off in the new intro?', 'Cancel clears the message too')
    d1Rows(`UPDATE video_share SET off_at = 1 WHERE video_id = '${videoId}'`)
    await button('Send invite').click()
    await saysHere('This link is off.')
    await button('Turn it back on').click()
    await button('Send invite').waitFor()
    expect((await share.getByLabel('Message (optional)').inputValue()) === 'Anything off in the new intro?', 'a link that someone else turned off is shown as off, and what was typed is still there after turning it on')
    const invitedAt = w.log().length
    await button('Send invite').click()
    await saysHere('Invite sent to priya@example.com. vp-1@example.com is already on the team.')
    const invite = await emailTo(w.log, 'priya@example.com', '.* shared “Launch day vlog” with you', invitedAt)
    expect(invite.includes(`link=${shared().token}`) && invite.includes('Anything off in the new intro?') && invite.includes('works for priya@example.com') && shared().access === 'invited', 'an invite by email opens the video for that person and sends the link with the message; Enter does not send it, a wrong address is named, and a teammate is left out', invite)
    await share.getByText('priya@example.com', { exact: true }).waitFor()
    await shareShot('3-people')
    await page.evaluate(() => Object.assign(navigator.clipboard, { writeText: async (text: string) => void Object.assign(window, { copied: text }) }))
    await button('Copy link').click()
    await button('Copied').waitFor()
    expect((await page.evaluate(() => (window as unknown as { copied: string }).copied)).endsWith(`/watch?link=${shared().token}`), 'Copy link copies the link of the page for guests')
    await pickOption(share, 'Link access', 'Team only')
    await settled('team only again', () => shared().access === 'team')
    await share.getByLabel('Add people by email').fill('marcus@example.com')
    await button('Send invite').click()
    await saysHere('would get back in too: priya@example.com')
    await shareShot('4-lets-in')
    expect(shared().access === 'team', 'adding someone to a team-only video first names who else would get back in')
    await button('Let them all in').click()
    await saysHere('Invite sent to marcus@example.com.')
    expect(shared().access === 'invited' && (await share.getByText(/^Invited /).count()) === 2, 'and then lets them all in')

    await button('Link settings').click()
    await share.getByLabel('Let guests download the video').click()
    await settled('Link settings: no download', () => shared().allow_download === 0)
    await share.getByLabel('Show earlier versions').click()
    await settled('no earlier versions', () => shared().show_earlier_versions === 0)
    await share.getByLabel('Turn off automatically').click()
    await share.getByLabel('Last day').waitFor()
    const nextYear = new Date().getFullYear() + 1
    await share.getByLabel('Last day').fill('30000-03-05').catch(() => undefined)
    await share.getByLabel('Last day').fill(`${nextYear}-03-05`)
    await settled('and off after a day the creator picks, at its end where they are', () => shared().off_at === new Date(`${nextYear}-03-05T23:59:59`).getTime())
    await shareShot('5-settings')
    await share.getByLabel('Last day').focus()
    await page.keyboard.type(`0325${nextYear}`)
    await settled('a day typed on the keyboard, which is a valid day after its first digit too', () => shared().off_at === new Date(`${nextYear}-03-25T23:59:59`).getTime())
    expect((await share.getByRole('alert').count()) === 0, 'without a word about someone else')
    await share.getByLabel('Turn off automatically').click()
    await settled('or never', () => shared().off_at === null)
    const oldToken = shared().token
    await button('Replace link').click()
    await saysHere('The old link stops working for everyone who has it')
    await shareShot('6-replace')
    await button('Replace link').click()
    await saysHere('The link is new.')
    expect(shared().token !== oldToken && (await share.getByText('Not emailed yet').count()) === 2, 'Replace link asks first, and then shows who needs the new one')
    d1Rows(`UPDATE video_share SET access = 'team' WHERE video_id = '${videoId}'`)
    await button('Email the link to priya@example.com').click()
    await saysHere('Can’t open it while it’s team only')
    expect((await button('Email the link to priya@example.com').count()) === 0, 'a video that someone else made team only is shown as that, instead of emailing a link that would not open')
    await pickOption(share, 'Link access', 'Team and invited people')
    await settled('open to them again', () => shared().access === 'invited')
    const newLinkAt = w.log().length
    await button('Email the link to priya@example.com').click()
    await saysHere('Invite sent to priya@example.com.')
    expect((await emailTo(w.log, 'priya@example.com', '.* shared', newLinkAt)).includes(shared().token), 'which one click emails them')
    for (const email of ['marcus@example.com', 'priya@example.com']) {
      await button(`Remove ${email}`).click()
      await saysHere(`${email} was removed.`)
    }
    expect(d1Rows(`SELECT count(*) AS n FROM video_share_person WHERE video_id = '${videoId}'`)[0].n === 0, 'Remove takes someone off the list')
    await page.setViewportSize({ width: 390, height: 844 })
    d1Rows(`UPDATE brand SET name = '${'averylonghandle'.repeat(4)}' WHERE id = 'vp_b1'`)
    d1Rows(`INSERT INTO video_share_person (video_id, email, role) VALUES ('${videoId}', '${'alexandra.montgomery@internationalproductioncompany.example.com'}', 'comment')`)
    await button('Close').click()
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await button('Copy link').waitFor()
    await shareShot('7-phone')
    expect(await page.evaluate(() => [...document.querySelectorAll('dialog, dialog li, dialog h2')].every((el) => el.scrollWidth <= el.clientWidth + 1)), 'the window fits a phone, with a long address and team name')
    await share.getByRole('combobox', { name: 'Link access' }).click()
    await page.waitForTimeout(300) // The list slides in.
    await shareShot('8-phone-access')
    await page.keyboard.press('Escape')
    d1Rows(`UPDATE brand SET name = 'Brand 1' WHERE id = 'vp_b1'`)
    d1Rows(`DELETE FROM video_share_person WHERE video_id = '${videoId}'`)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1280, height: 900 })

    console.log('\nThe page behind the link')
    // Not over MCP, as above: the week's free calls would run out.
    const settings = (values: string) => d1Rows(`UPDATE video_share SET ${values}`)
    const { url: link } = await sharing('get_video_sharing')
    const visitor = async (options: object = {}) => {
      const opened = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', ...options })).newPage()
      opened.setDefaultTimeout(15_000)
      return opened
    }
    const shotOf = (of: Page, name: string) => of.screenshot({ path: join(OUT, `watch-${name}.png`), fullPage: true })
    const says = (of: Page, words: string) => of.getByText(words).first().waitFor()
    const plays = (of: Page, version: number) => of.getByLabel(`Launch day vlog, version ${version}`, { exact: true }).waitFor().then(() => of.waitForFunction(() => (document.querySelector('main video') as HTMLVideoElement | null)?.readyState))
    /** Signs in on the page itself, with the emailed code. */
    async function confirm(of: Page, email: string) {
      await hydrated(of, 'input[name=email]')
      await of.getByLabel('Email').fill(email)
      const since = w.log().length
      await submitWhenTurnstileReady(of, 'Email me a code')
      await of.getByLabel('Code').fill(await codeSentTo(w.log, email, since))
      await of.getByRole('button', { name: 'Continue', exact: true }).click()
    }
    settings(`access = 'link', off_at = NULL, show_earlier_versions = 0, allow_download = 0`)
    const priya = await visitor({ recordVideo: { dir: OUT, size: { width: 1280, height: 900 } } })
    const headers = (await priya.goto(link))!.headers()
    await plays(priya, 2)
    await hydrated(priya, 'main button')
    await priya.getByRole('button', { name: 'Play', exact: true }).first().click()
    await priya.waitForFunction(() => document.querySelector('video')!.currentTime > 0.5)
    await shotOf(priya, '1-stranger')
    expect(headers['referrer-policy'] === 'no-referrer' && headers['cache-control'] === 'no-store' && headers['x-frame-options'] === 'DENY', 'a stranger plays v2 without an account, on a page that keeps its address private', headers)
    const source = await (await fetch(link)).text()
    const told = ['Vertical, with a tighter ending.', 'cut 2.mp4', 'vp-1@example.com', videoId, first.fileId].filter((secret) => source.includes(secret))
    expect(source.includes('Launch day vlog') && told.length === 0 && (await priya.getByRole('link', { name: 'Download' }).count()) === 0 && (await priya.getByRole('combobox').count()) === 0, 'the page has the title, and no note, file name, email, video id, earlier version or download', told)
    settings('show_earlier_versions = 1, allow_download = 1')
    await priya.reload()
    await plays(priya, 2)
    await hydrated(priya, 'main button')
    await pickOption(priya, 'Versions', 'Version 1')
    await plays(priya, 1)
    const [saved] = await Promise.all([priya.waitForEvent('download'), priya.getByRole('link', { name: 'Download' }).click()])
    expect(new URL(priya.url()).searchParams.get('v') === '1' && priya.url().startsWith(link) && saved.suggestedFilename() === 'Launch day vlog v1.mp4', 'with both allowed, they pick v1 and download it under the title', saved.suggestedFilename())
    await page.goto(link)
    await says(page, 'This is the page your guests see.')
    await shotOf(page, '2-team')
    const inApp = await page.getByRole('link', { name: 'Open in glendy' }).getAttribute('href')
    expect(inApp === `${new URL(made.url).pathname}?v=2`, 'the way into the app names the version on screen, so a newer one still uploading does not replace it', inApp)
    await page.goto(`${link}&v=1`)
    await page.getByRole('link', { name: 'Open in glendy' }).click()
    await page.waitForURL(`${made.url}?v=1`)
    expect(true, 'the creator sees the same page, with a way into the app at the version they watch')

    console.log('\nComments for everyone')
    const wrote = (words: string) => d1Rows(`SELECT id, team_only FROM video_comment WHERE body = '${words}'`)[0] as { id: string; team_only: number }
    const inList = page.getByRole('region', { name: 'Comments' })
    async function write(words: string, forEveryone: boolean) {
      await page.getByLabel('Add a comment').fill(words)
      if (forEveryone) await pickOption(page, 'Who can see it', 'Everyone')
      await page.getByRole('button', { name: 'Comment', exact: true }).click()
      await inList.getByText(words).waitFor()
    }
    await page.goto(made.url)
    await hydrated(page, 'main button')
    await page.waitForFunction(() => (document.querySelector('main video') as HTMLVideoElement | null)?.readyState)
    await page.evaluate(() => void (document.querySelector('video')!.currentTime = 3))
    const audience = page.getByRole('combobox', { name: 'Who can see it' })
    await page.getByLabel('Add a comment').fill('Budget is gone.')
    await audience.click()
    await page.waitForFunction(() => getComputedStyle(document.querySelector('[role=tabpanel] [role=listbox]')!).opacity === '1')
    const cut = await page.getByRole('tabpanel').evaluate((panel) => panel.scrollWidth - panel.clientWidth)
    await page.screenshot({ path: join(OUT, 'comments-0-menu.png') })
    await page.getByRole('option', { name: /^Everyone/ }).click()
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await pickOption(share, 'Link access', 'Team only')
    await audience.waitFor({ state: 'detached' })
    await button('Close').click()
    await page.getByRole('button', { name: 'Comment', exact: true }).click()
    await inList.getByText('Budget is gone.').waitFor()
    expect(cut === 0 && wrote('Budget is gone.').team_only === 1, 'the menu of who can see a comment fits the panel, and a video that goes back to the team while one is written keeps it for the team', cut)
    d1Rows(`DELETE FROM video_comment WHERE id = '${wrote('Budget is gone.').id}'`)
    settings(`access = 'link'`)
    await page.reload()
    await hydrated(page, 'main button')
    await page.waitForFunction(() => (document.querySelector('main video') as HTMLVideoElement | null)?.readyState)
    await page.evaluate(() => void (document.querySelector('video')!.currentTime = 3))
    await page.getByLabel('At 0:03').waitFor()
    await write('Is the logo on long enough?', true)
    await write('The client hates this logo.', false)
    expect(wrote('Is the logo on long enough?').team_only === 0 && wrote('The client hates this logo.').team_only === 1, 'a comment is for everyone only when its author says so, each time')
    const question = inList.getByRole('listitem').filter({ hasText: 'Is the logo on long enough?' }).first()
    await question.getByRole('button', { name: 'Reply' }).click()
    await question.getByLabel('Your reply').fill('Legal wants it longer.')
    await question.getByRole('button', { name: 'Send reply' }).click()
    await question.getByText('Legal wants it longer.').waitFor()
    await question.getByLabel('Your reply').waitFor({ state: 'detached' })
    await question.getByRole('button', { name: 'Reply', exact: true }).click()
    await question.getByLabel('Your reply').fill('It stays two seconds.')
    await pickOption(question, 'Who can see it', 'Everyone')
    await page.screenshot({ path: join(OUT, 'comments-1-team.png'), fullPage: true })
    await question.getByRole('button', { name: 'Send reply' }).click()
    await question.getByRole('listitem').filter({ hasText: 'It stays two seconds.' }).waitFor()
    await question.getByLabel('Your reply').waitFor({ state: 'detached' })
    await page.screenshot({ path: join(OUT, 'comments-2-team.png'), fullPage: true })
    expect((await question.getByText('Team only').count()) === 1, 'and so is a reply: the one for the team says that it is')
    // Guests can't write on the page yet, so this is what the operation saves.
    d1Rows(`INSERT INTO user (id, name, email, email_verified) VALUES ('gia', 'Gia M.', 'gia@example.com', 1)`)
    d1Rows(`INSERT INTO video_comment (id, draft_id, author_user_id, from_guest, team_only, body, time_ms) SELECT 'vc_guest', draft_id, 'gia', 1, 0, 'Can it stay longer?', 4000 FROM video_comment WHERE body = 'Is the logo on long enough?'`)
    await page.reload()
    const fromGuest = inList.getByRole('listitem').filter({ hasText: 'Can it stay longer?' })
    await fromGuest.getByText('Guest', { exact: true }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(OUT, 'comments-3-guest.png'), fullPage: true })
    expect((await inList.getByText('Guest', { exact: true }).count()) === 1, 'the team sees which comment a guest wrote')
    await priya.goto(`${link}&v=1`)
    await plays(priya, 1)
    await hydrated(priya, 'main button')
    const guestList = priya.getByRole('region', { name: 'Comments' })
    await guestList.getByText('It stays two seconds.').waitFor()
    await shotOf(priya, '9-comments')
    const guestSource = await (await fetch(link)).text()
    const inside = ['Legal wants it longer.', 'The client hates this logo.', 'The logo is cropped here.', 'Hold this frame longer.', 'vp-1@example.com', 'vp_u1'].filter((words) => guestSource.includes(words))
    expect(guestSource.includes('Is the logo on long enough?') && inside.length === 0, 'a stranger reads what is for everyone, and the page has nothing of what the team wrote for itself', inside)
    await guestList.getByRole('button', { name: 'Show version 2 at 0:03' }).click()
    await plays(priya, 2)
    await priya.waitForFunction(() => document.querySelector('video')!.currentTime === 3)
    expect(!new URL(priya.url()).searchParams.has('v'), 'its time opens the version it is on, at that moment')
    const small = await visitor({ viewport: { width: 390, height: 844 } })
    await small.goto(link)
    await small.getByText('It stays two seconds.').waitFor()
    await shotOf(small, '10-comments-phone')
    expect(await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'and the list fits a phone')
    await small.context().close()
    // The checks below count the comments made before.
    d1Rows(`DELETE FROM video_comment WHERE id IN ('${wrote('Is the logo on long enough?').id}', '${wrote('The client hates this logo.').id}', 'vc_guest')`)

    settings(`access = 'invited', show_earlier_versions = 0, allow_download = 0`)
    await sharing('add_video_people', { emails: ['priya@example.com'] })
    await priya.goto(link)
    await says(priya, 'You need access')
    await shotOf(priya, '3-needs-access')
    await priya.route('**/api/auth/sign-in/social', (route) => route.abort())
    const google = priya.waitForRequest((request) => request.url().includes('/api/auth/sign-in/social'))
    await priya.goto(`${link}&v=1`)
    await hydrated(priya, 'main button')
    await priya.getByRole('button', { name: 'Continue with Google' }).click()
    expect((await google).postDataJSON().callbackURL === `${new URL(link).pathname}${new URL(link).search}&v=1`, 'Google sign-in comes back to the same link and version')
    await priya.goto(link)
    const closed = await (await fetch(link)).text()
    expect(!closed.includes('Launch day vlog') && !closed.includes(second.fileId), 'for invited people only, a stranger is asked for their email, and learns nothing of the video')
    const outsider = 'alexandra.montgomery@internationalproductioncompany.example.com'
    await confirm(priya, outsider)
    await says(priya, `This video isn’t shared with ${outsider}.`)
    await shotOf(priya, '4-not-shared')
    await priya.setViewportSize({ width: 320, height: 640 })
    expect(await priya.evaluate(() => [...document.querySelectorAll('main p')].every((p) => p.scrollWidth <= p.clientWidth)), 'a long address stays in the card on a small phone')
    await priya.setViewportSize({ width: 1280, height: 900 })
    await priya.getByRole('button', { name: 'Switch account' }).click()
    await confirm(priya, 'priya@example.com')
    await plays(priya, 2)
    expect((await priya.getByText('your guests').count()) === 0, 'someone else is told which email was not invited, switches, and Priya gets in with her code')
    settings(`access = 'team'`)
    await priya.reload()
    await says(priya, 'This video isn’t shared with priya@example.com.')
    await page.goto(link)
    await says(page, 'Only your team can open this link.')
    expect(true, 'team only again: Priya is out, and the creator is told')

    await hydrated(priya, 'main button')
    await priya.getByLabel('Your name').fill('Priya Shah')
    await priya.getByLabel('Message (optional)').fill('I edit the sponsor cut.')
    await shotOf(priya, '9-ask')
    // Another tab switches to the creator's account.
    const signedIn = await priya.context().cookies()
    await priya.context().addCookies(await page.context().cookies())
    await priya.getByRole('button', { name: 'Send request' }).click()
    await says(priya, 'Only your team can open this link.')
    expect(d1Rows(`SELECT count(*) AS n FROM video_access_request WHERE video_id = '${videoId}' AND declined_at IS NULL`)[0].n === 0, 'a request typed as Priya is not sent as someone else after switching accounts, and the page shows who it is now')
    await priya.context().addCookies(signedIn)
    await priya.reload()
    await hydrated(priya, 'main button')
    await priya.getByLabel('Your name').fill('Priya Shah')
    await priya.getByLabel('Message (optional)').fill('I edit the sponsor cut.')
    const askedAt = w.log().length
    await priya.getByRole('button', { name: 'Send request' }).click()
    await says(priya, 'We’ll email priya@example.com if you get access.')
    await shotOf(priya, '10-asked')
    const request = await emailTo(w.log, 'vp-1@example.com', 'Priya Shah asks to see “Launch day vlog”', askedAt)
    const reviewUrl = /Review request: (\S+)/.exec(request)?.[1] ?? ''
    expect(request.includes('I edit the sponsor cut.') && reviewUrl.startsWith(`${w.base}/login?next=`), 'Priya asks for access with a name and a message, and the creator is emailed', request)
    await priya.reload()
    await says(priya, 'Request sent')
    expect(true, 'coming back to the link says that the request was sent')

    // Marcus was invited before, and Alexandra asks too.
    d1Rows(`INSERT INTO video_share_person (video_id, email, role) VALUES ('${videoId}', 'marcus@example.com', 'comment')`)
    d1Rows(`INSERT INTO video_access_request (video_id, user_id, message) SELECT '${videoId}', id, '${'Averylongword'.repeat(20)}' FROM user WHERE email = '${outsider}'`)
    d1Rows(`UPDATE user SET name = '${'Alexandra'.repeat(8)}' WHERE email = '${outsider}'`)
    await page.goto(made.url)
    await page.getByRole('button', { name: 'Share, 2 people ask for access' }).waitFor()
    await page.screenshot({ path: join(OUT, 'ask-1-badge.png') })
    const signedOut = await visitor({ viewport: { width: 390, height: 844 } })
    await signedOut.goto(reviewUrl)
    await hydrated(signedOut, 'input[name=email]')
    await signedOut.getByRole('button', { name: 'Email me a login code instead' }).click()
    await hydrated(signedOut, 'input[name=email]')
    await signedOut.getByLabel('Email').fill('vp-1@example.com')
    const codeAt = w.log().length
    await submitWhenTurnstileReady(signedOut, 'Email me a code')
    await signedOut.getByLabel('Code').fill(await codeSentTo(w.log, 'vp-1@example.com', codeAt))
    await signedOut.getByRole('button', { name: 'Log in', exact: true }).click()
    await signedOut.getByRole('dialog').getByText('Priya Shah asks for access').waitFor()
    await signedOut.screenshot({ path: join(OUT, 'ask-2-phone.png') })
    expect(await signedOut.evaluate(() => [...document.querySelectorAll('dialog, dialog li, dialog li p')].every((el) => el.scrollWidth <= el.clientWidth + 1)), "the email's button opens the Share window with the requests, also after logging in, and it fits a phone with a long name and message")
    await signedOut.context().close()
    await page.goto(reviewUrl)
    await saysHere('Allowing Priya Shah changes it to “Team and invited people”.')
    await shareShot('9-requests')
    d1Rows(`INSERT INTO user (id, name, email, email_verified) VALUES ('kim', 'Kim', 'kim@example.com', 1)`)
    d1Rows(`INSERT INTO video_access_request (video_id, user_id) VALUES ('${videoId}', 'kim')`)
    await page.reload()
    await share.getByText('Kim asks for access').waitFor()
    d1Rows(`DELETE FROM video_access_request WHERE user_id = 'kim'`)
    await hydrated(page, 'main button')
    await button('Decline kim@example.com').click()
    await saysHere('Someone else changed the sharing')
    expect((await share.getByText('Kim').count()) === 0, 'Decline on a request that a teammate answered says so, and shows how it is now')
    await button(`Decline ${outsider}`).click()
    await saysHere(`You declined ${outsider}. We don’t tell them.`)
    await button('Allow priya@example.com').click()
    await saysHere('would get back in too: marcus@example.com')
    await shareShot('10-request-lets-in')
    expect(shared().access === 'team', 'Decline takes a request away, and Allow first names who else would get back in')
    // Priya had her three emails of the day above.
    d1Rows(`DELETE FROM video_invite_email`)
    const allowedAt = w.log().length
    await button('Let them all in').click()
    await saysHere('Invite sent to priya@example.com.')
    const granted = await emailTo(w.log, 'priya@example.com', '.* gave you access to “Launch day vlog”', allowedAt)
    expect(granted.includes(shared().token) && shared().access === 'invited' && (await share.getByText('asks for access').count()) === 0, 'Allow lets Priya in and emails the link, although she had an invite before', granted)
    await button('Close').click()
    await page.waitForURL(made.url)
    await page.getByRole('button', { name: 'Share', exact: true }).waitFor()
    d1Rows(`INSERT INTO video_access_request (video_id, user_id) VALUES ('${videoId}', 'kim')`)
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await share.getByText('Kim asks for access').waitFor()
    await button('Close').click()
    await page.getByRole('button', { name: 'Share, 1 person asks for access' }).waitFor()
    d1Rows(`DELETE FROM video_access_request WHERE user_id = 'kim'`)
    await page.getByRole('button', { name: 'Share, 1 person asks for access' }).click()
    await button('Copy link').waitFor()
    await button('Close').click()
    await page.getByRole('button', { name: 'Share', exact: true }).waitFor()
    // Without a version there is nothing to share, but still someone to answer.
    d1Rows(`INSERT INTO video (id, brand_id, slug, title) VALUES ('bare', 'vp_b1', 'bare', 'Nothing yet')`)
    d1Rows(`INSERT INTO video_access_request (video_id, user_id) VALUES ('bare', 'kim')`)
    await page.goto(`${w.base}/videos/bare`)
    await hydrated(page, 'main button')
    await page.getByRole('button', { name: 'Share, 1 person asks for access' }).click()
    await button('Decline kim@example.com').click()
    await saysHere('You declined kim@example.com.')
    await page.waitForTimeout(1000)
    expect(await button('Copy link').isVisible(), 'the window stays open after the last request is answered, also on a video without a version')
    await button('Close').click()
    await page.waitForTimeout(300)
    expect((await page.getByRole('button', { name: /^Share/ }).count()) === 0, 'and then there is no Share button until there is a version')
    d1Rows(`DELETE FROM video WHERE id = 'bare'`)
    await priya.goto(link)
    await plays(priya, 2)
    expect(true, 'closing the window leaves the plain address and no count, and Priya watches')
    settings(`access = 'link', off_at = 1`)
    await priya.reload()
    await says(priya, 'This link is off')
    await priya.getByRole('button', { name: 'Switch account' }).waitFor()
    await page.goto(link)
    await says(page, 'This link is off. Turned on, it opens for anyone who has it.')
    await shotOf(page, '5-team-off')
    const current = shared().token
    settings(`access = 'invited', updated_at = updated_at + 1`)
    await page.getByRole('button', { name: 'Turn it back on' }).click()
    await says(page, 'Someone else changed the sharing')
    await says(page, 'Turned on, it opens for the people you invited.')
    expect(shared().off_at !== null, 'a page left open turns nothing on when a teammate changed who gets in, and says who it is now')
    settings(`access = 'link'`)
    await page.reload()
    await hydrated(page, 'main button')
    settings(`token = 'another', updated_at = updated_at + 1`)
    await page.getByRole('button', { name: 'Turn it back on' }).click()
    await says(page, 'This link doesn’t work')
    expect(shared().off_at !== null, 'a page left open does not turn on a link that replaced its own')
    settings(`token = '${current}'`)
    await page.reload()
    await hydrated(page, 'main button')
    await page.getByRole('button', { name: 'Turn it back on' }).click()
    await says(page, 'This is the page your guests see.')
    expect(shared().off_at === null, 'the creator turns the link back on from the page itself')
    settings('off_at = 1')
    const phone = await visitor({ viewport: { width: 390, height: 844 } })
    await phone.goto(link)
    await hydrated(phone, 'main button')
    await shotOf(phone, '6-off-phone')
    await phone.getByRole('button', { name: 'Log in', exact: true }).click()
    await phone.getByLabel('Email').waitFor()
    expect(true, 'a link that is off says so: Priya can switch accounts, a stranger can log in, and the creator still watches')
    settings('off_at = NULL, show_earlier_versions = 1, allow_download = 0')
    d1Rows(`UPDATE brand SET name = '${'averylonghandle'.repeat(4)}' WHERE id = 'vp_b1'`)
    const abroad = await visitor({ locale: 'ar', viewport: { width: 390, height: 844 } })
    for (const [small, name] of [[phone, '7-phone'], [abroad, '8-arabic-phone']] as const) {
      await small.goto(link)
      await small.waitForFunction(() => (document.querySelector('main video') as HTMLVideoElement | null)?.readyState)
      await hydrated(small, 'main button')
      await small.getByRole('combobox').click()
      const menu = (await small.getByRole('listbox').boundingBox())!
      const fits = await small.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      await shotOf(small, name)
      expect(menu.x >= 0 && menu.x + menu.width <= 390 && fits, `${name}: the page fits a phone, also with the version menu open and a long team name`, menu)
    }
    expect((await abroad.locator('html').getAttribute('dir')) === 'rtl', 'and mirrors in Arabic')
    d1Rows(`UPDATE brand SET name = 'Brand 1' WHERE id = 'vp_b1'`)
    const { url: newLink } = await sharing('replace_video_link')
    for (const dead of [link, `${w.base}/watch`]) {
      await priya.goto(dead)
      await says(priya, 'This link doesn’t work')
    }
    await priya.goto(newLink)
    await plays(priya, 2)
    expect(true, 'a replaced link and an empty one say that they don\'t work, and the new one plays')
    await Promise.all([priya, phone, abroad].map((of) => of.context().close()))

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

    console.log("\nThe review page on the creator's computer")
    const v4 = await requestDraft(v2, 'Vertical again, brighter.')
    const footage = (await w.call('request_video_asset_upload', { videoId, fileName: v1, contentType: 'video/mp4', sizeBytes: sizeOf(v1) })) as unknown as Opened
    const reviewOf = async (id: string, files: { fileId: string; path: string }[]) => (await w.call('request_video_review', { videoId: id, files })) as unknown as { command: string; expiresAt: string }
    const { command } = await reviewOf(videoId, [{ fileId: v4.fileId, path: v2 }, { fileId: footage.fileId, path: v1 }])
    const url = await run(command)
    expect(/^http:\/\/localhost:\d+\/review\/videos\//.test(url), 'request_video_review: its command prints a localhost URL', url)
    // No login: another browser, which has never been to the site.
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', recordVideo: { dir: OUT, size: { width: 1280, height: 900 } } })
    const review = await context.newPage()
    review.setDefaultTimeout(15_000)
    const requests: string[] = []
    review.on('request', (r) => requests.push(`${r.url()} ${JSON.stringify(r.headers())}`))
    await review.goto(url)
    await hydrated(review, 'main button')
    const playing = () => review.waitForFunction(() => (document.querySelector('section video') as HTMLVideoElement | null)?.readyState)
    await playing()
    await review.getByLabel('Launch day vlog, version 4', { exact: true }).waitFor()
    const cloud = r2Keys(`brands/vp_b1/videos/${videoId}/drafts/${v4.fileId}`)
    await tab(review, 'Versions')
    await review.getByRole('link', { name: 'Version 4' }).getByText('On this computer').waitFor()
    await tab(review, 'Files')
    expect(cloud.length === 0 && (await review.getByText('On this computer').count()) === 1, 'the page plays v4 with nothing of it in the cloud, and says that v4 and the footage are on this computer')
    // Its frame and its player read the file from disk, as nothing else has it.
    const clip = review.getByRole('listitem').filter({ hasText: 'On this computer' })
    await clip.locator('img').waitFor()
    await clip.getByRole('button').click()
    await review.waitForFunction(() => (document.querySelector('dialog[open] video') as HTMLVideoElement | null)?.readyState)
    await review.screenshot({ path: join(OUT, 'review-1b-file.png') })
    const names = await review.locator('a, button').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label') ?? el.textContent ?? ''))
    expect((await review.locator('nav, aside').count()) === 0 && !names.some((n) => /All videos|Edit|Upload|^Delete (?!comment|reply)|Log|Settings/.test(n)), 'the footage opens full screen from disk, nothing leads out of the page, and nothing changes the video', names)
    await review.keyboard.press('Escape')
    await tab(review, 'Comments')
    await review.screenshot({ path: join(OUT, 'review-1-page.png'), fullPage: true })

    await review.evaluate(() => void ((document.querySelector('section video') as HTMLVideoElement).currentTime = 2.5))
    await review.getByLabel('At 0:02').waitFor()
    await review.getByLabel('Add a comment').fill('Hold this one longer.')
    await review.getByRole('button', { name: 'Comment', exact: true }).click()
    const notes2 = review.getByRole('region', { name: 'Comments' })
    await notes2.getByText('Hold this one longer.').waitFor()
    const [mine] = (await opened()).filter((c) => c.versionNumber === 4)
    expect(mine.body === 'Hold this one longer.' && mine.timeMs === 2500 && mine.agent === null, 'a comment at 0:02 is in the cloud at once, and the agent reads it', mine)
    await w.call('create_video_comment_reply', { commentId: mine.id, body: 'Two seconds more in v5.' })
    await notes2.getByText('Two seconds more in v5.').waitFor()
    expect(true, "the agent's reply shows on the open page by itself")

    // The creator takes the prompt from the page. The agent answers with a new version, the moment in it, and proof.
    const askAgent = async (on: Page, count: string) => {
      await on.getByRole('button', { name: `Address ${count} with AI` }).click()
      const dialog = on.getByRole('dialog', { name: 'Address comments with AI' })
      await dialog.getByRole('button', { name: 'Copy prompt' }).click()
      return { dialog, prompt: await on.evaluate(() => navigator.clipboard.readText()) }
    }
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await review.getByLabel('Add a comment').fill('Make the ending brighter.')
    await review.getByRole('button', { name: 'Comment', exact: true }).click()
    await notes2.getByText('Make the ending brighter.').waitFor()
    const asked = await askAgent(review, '2 comments')
    await review.screenshot({ path: join(OUT, 'review-5-prompt.png') })
    expect(asked.prompt.includes(`list_video_comments {"videoId":"${videoId}"}`) && asked.prompt.includes("Don't resolve"), 'the review page hands over a prompt for the comments the agent has not answered, on v3 and v4', asked.prompt)
    await review.keyboard.press('Escape')

    const [task] = (await opened()).filter((c) => c.body === 'Make the ending brighter.')
    const proofCut = await requestDraft(v2, 'Brighter ending.')
    const reply = await w.call('create_video_comment_reply', { commentId: task.id, body: 'Brighter from 0:03 to the end. The still is from the new version.', moment: { draftId: proofCut.fileId, timeMs: 3000 } })
    const tooLate = await w.call('create_video_comment_reply', { commentId: task.id, body: 'x', moment: { draftId: second.fileId, timeMs: 60_000 } })
    expect(typeof reply.commentId === 'string' && tooLate.error === 'past_end', 'create_video_comment_reply takes the moment of the change in v5, and refuses one after the end', [reply, tooLate])
    const attach = async (commentId: unknown, files: [path: string, contentType: string][]) => {
      const { uploads } = await w.call('request_video_comment_attachments', { commentId, files: files.map(([fileName, contentType]) => ({ fileName, contentType, sizeBytes: sizeOf(fileName) })) })
      return (uploads as (Opened & { uploadId: string })[]).map((upload) => ({ ...upload, type: 'attachment' as const, fileId: upload.uploadId }))
    }
    const inUploads = async () => {
      const lists = await Promise.all(['photo', 'video', 'file'].map((kind) => w.call('list_uploads', { kind })))
      return lists.flatMap((list) => (list.uploads as { uploadId: string }[]).map((upload) => upload.uploadId))
    }
    const proof = await attach(reply.commentId, [[still, 'image/png'], [change, 'video/mp4'], [grade, 'application/octet-stream']])
    await run((await reviewOf(videoId, [{ fileId: proofCut.fileId, path: v2 }, { fileId: proof[0].fileId, path: still }, { fileId: proof[1].fileId, path: change }])).command)
    const answered = notes2.getByRole('listitem').filter({ hasText: 'Make the ending brighter.' }).first()
    await answered.getByRole('button', { name: 'Open after 0:03.png' }).waitFor()
    await answered.getByRole('button', { name: 'Open the change.mp4' }).waitFor()
    await answered.getByRole('listitem').filter({ hasText: 'grade.cube' }).getByText('Not uploaded yet').waitFor()
    await review.waitForFunction(() => [...document.querySelectorAll('[aria-label="Attachments"] img')].filter((img) => (img as HTMLImageElement).naturalWidth).length === 2)
    await answered.scrollIntoViewIfNeeded()
    await review.screenshot({ path: join(OUT, 'review-6-proof.png') })
    expect(proof.every((p) => r2Keys(`brands/vp_b1/library/${p.fileId}`).length === 0) && (await inUploads()).length === 0, 'the still and the clip show on the open page from disk, with nothing uploaded, and the third file says it is not here yet')
    await answered.getByRole('button', { name: 'Open the change.mp4' }).click()
    await review.waitForFunction(() => (document.querySelector('dialog[open] video') as HTMLVideoElement | null)?.readyState)
    await review.screenshot({ path: join(OUT, 'review-7-clip.png') })
    await review.keyboard.press('Escape')
    await answered.getByRole('button', { name: 'Show version 5 at 0:03' }).click()
    await review.getByLabel('Launch day vlog, version 5', { exact: true }).waitFor()
    await review.waitForFunction(() => { const v = document.querySelector('section video') as HTMLVideoElement | null; return v?.readyState && v.currentTime === 3 && v.paused })
    await notes2.getByRole('heading', { name: 'Open on earlier versions' }).waitFor()
    await notes2.getByRole('listitem').filter({ hasText: 'Make the ending brighter.' }).first().getByRole('button', { name: 'Show 0:03 in the player' }).waitFor()
    await review.waitForTimeout(500)
    await review.screenshot({ path: join(OUT, 'review-8-moment.png') })
    expect(true, 'its moment opens v5 at 0:03, where the comment is still at hand with its proof')
    await review.setViewportSize({ width: 390, height: 844 })
    await answered.scrollIntoViewIfNeeded()
    await review.screenshot({ path: join(OUT, 'review-9-proof-phone.png') })
    await review.setViewportSize({ width: 1280, height: 900 })
    const early2 = await finalize(proof[0])
    const goOn = await resend(proof[0], still)
    expect(early2.error === 'not_uploaded' && String(goOn.missingParts) === '1', 'an attachment not sent yet: not_uploaded, and request_video_file_upload opens it again', [early2, goOn])
    proof[0].uploadCommand = goOn.uploadCommand
    for (const file of proof) {
      const problem = await shell(file.uploadCommand)
      if (problem || (await finalize(file)).ok !== true) throw new Error(`FAIL the proof did not upload: ${problem}`)
    }
    const attachments = (await opened()).find((c) => c.id === task.id)!.replies[0].attachments
    const bytes = await Promise.all(attachments.map(async ({ id }) => Buffer.from(await (await fetch(((await w.call('get_upload_file', { uploadId: id })) as unknown as { url: string }).url)).arrayBuffer())))
    expect(attachments.every((a) => a.status === 'ready') && [still, change, grade].every((path, i) => bytes[i].equals(readFileSync(path))), 'uploaded in the background, all three are in the thread for the agent to read, byte for byte', attachments)
    const listed = await inUploads()
    expect(proof.every((p) => listed.includes(p.fileId)) && !((await w.call('list_video_assets', { videoId })).assets as { fileName: string }[]).some((a) => ['after 0:03.png', 'grade.cube'].includes(a.fileName)), "they are in the brand's Uploads, and not among the project's files", listed)
    // Reads are limited per minute, so not in a tight loop.
    type Clip = { transcript: { lines: unknown[] } | null; storyboard: { sheetCount: number } }
    let seen: Clip | undefined
    for (let tries = 0; tries < 20 && !(seen?.transcript && seen.storyboard.sheetCount); tries++) {
      await review.waitForTimeout(4000)
      seen = (await w.call('get_upload_file', { uploadId: proof[1].fileId })).upload as Clip
    }
    expect(seen!.transcript!.lines.length > 0 && seen!.storyboard.sheetCount > 0, 'the clip gets a transcript and a storyboard, as every video in Uploads', seen)
    const answer = await w.call('create_video_comment_reply', { commentId: mine.id, body: 'Shown again.' })
    const [spare] = await attach(answer.commentId, [[grade, 'application/octet-stream']])
    await shell(spare.uploadCommand)
    await finalize(spare)
    await w.call('delete_video_comment', { commentId: answer.commentId })
    expect((await inUploads()).includes(spare.fileId) && r2Object(`brands/vp_b1/library/${spare.fileId}`).equals(readFileSync(grade)), 'deleting a reply keeps its file in Uploads')

    // The same on the creator's own page, with the files from the cloud. It gives the prompt once an agent is connected.
    const openPrompt = async () => {
      await page.getByRole('button', { name: 'Edit with AI' }).click()
      const dialog = page.getByRole('dialog', { name: 'Edit with AI' })
      return { dialog, copy: dialog.getByRole('button', { name: 'Copy prompt' }) }
    }
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
    await page.goto(made.url)
    await hydrated(page, 'main button')
    const before = await openPrompt()
    await before.dialog.getByText('to your AI app to get the prompt').waitFor()
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(OUT, 'edit-1-connect.png') })
    expect((await before.dialog.getByText('Get ready to edit').count()) === 0, 'Edit with AI, with no agent connected, says how to connect one instead of giving the prompt')
    await w.call('verify_connection', {})
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto(made.url)
    await hydrated(page, 'main button')
    const onSite = page.getByRole('region', { name: 'Comments' }).getByRole('listitem').filter({ hasText: 'Make the ending brighter.' }).first()
    await onSite.getByRole('button', { name: 'Open after 0:03.png' }).click()
    await page.waitForFunction(() => (document.querySelector('dialog[open] img') as HTMLImageElement | null)?.naturalWidth)
    await page.keyboard.press('Escape')
    await onSite.getByText('grade.cube').waitFor()
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(OUT, 'mcp-4-proof.png') })
    await page.getByRole('button', { name: /^Address \d+ comments? with AI$/ }).click()
    await page.getByRole('dialog', { name: 'Address comments with AI' }).getByText('Address the review comments on my video').waitFor()
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(OUT, 'mcp-5-prompt.png') })
    await page.keyboard.press('Escape')

    const ready = await openPrompt()
    await ready.copy.waitFor()
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(OUT, 'edit-2-dialog.png') })
    await page.evaluate(() => void (navigator.clipboard.writeText = () => Promise.reject(new Error('denied'))))
    await ready.copy.click()
    await ready.dialog.getByRole('alert').getByText('The prompt didn’t copy.').waitFor()
    await page.screenshot({ path: join(OUT, 'edit-3-copy-failed.png') })
    const onScreen = await ready.dialog.locator('pre').textContent()
    expect((await ready.dialog.getByText('Copied').count()) === 0, 'a clipboard that refuses: an alert, and no "Copied"')
    await page.evaluate(() => void delete (navigator.clipboard as { writeText?: unknown }).writeText)
    await ready.copy.click()
    await ready.dialog.getByRole('button', { name: 'Copied' }).waitFor()
    await page.screenshot({ path: join(OUT, 'edit-4-copied.png') })
    const copied = await clipboard()
    expect(copied === onScreen && copied.startsWith('Get ready to edit my video “Launch day vlog”') && copied.includes(videoId) && (await ready.dialog.getByRole('alert').count()) === 0, 'Copy prompt then puts the prompt on screen on the clipboard, with the title and the video id, and says so', copied)
    const calls = [...copied.matchAll(/^\d\. (get_video|list_video_comments) (\{.*?\})/gm)]
    const answers = []
    for (const [, name, args] of calls) answers.push(await w.call(name, JSON.parse(args) as object))
    expect(calls.length === 2 && answers.every((a) => a.ok === true), 'the two calls in the copied prompt work against the real tools', answers)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: join(OUT, 'edit-5-phone.png') })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.keyboard.press('Escape')
    await onSite.getByRole('button', { name: 'Delete comment' }).click()
    await page.getByText('The comment and any replies are gone for good. Their attachments stay in Uploads.').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await onSite.getByRole('button', { name: 'Resolve' }).click()
    await onSite.waitFor({ state: 'detached' })
    expect(true, "the creator's page shows the proof from the cloud, and the creator resolves the comment there")
    await page.goto(`${w.base}/uploads`)
    const inLibrary = page.getByRole('list', { name: 'Your uploads' })
    for (const name of ['after 0:03', 'the change', 'grade']) await inLibrary.getByRole('button', { name: `Open ${name}`, exact: true }).first().waitFor()
    await page.waitForTimeout(1000)
    await page.screenshot({ path: join(OUT, 'mcp-6-uploads.png') })
    expect(true, 'and the Uploads page shows the files')

    const v6 = await requestDraft(v1, 'Held for two more seconds.')
    const again = await run((await reviewOf(videoId, [{ fileId: v6.fileId, path: v1 }])).command)
    await tab(review, 'Versions')
    await review.getByText('Held for two more seconds.').waitFor()
    expect(again === url && (await review.getByLabel('Launch day vlog, version 5', { exact: true }).count()) === 1, 'the next cut has the same URL. It joins the open page, which goes on playing v5')
    await review.getByRole('link', { name: 'Held for two more seconds.' }).click()
    await review.getByLabel('Launch day vlog, version 6', { exact: true }).waitFor()
    await playing()
    await tab(review, 'Comments')
    await notes2.getByText('No comments on this version.').waitFor()
    await review.screenshot({ path: join(OUT, 'review-2-next-cut.png'), fullPage: true })
    await review.setViewportSize({ width: 390, height: 844 })
    await review.waitForTimeout(500)
    await review.screenshot({ path: join(OUT, 'review-3-phone.png') })
    await review.setViewportSize({ width: 1280, height: 900 })
    expect(true, 'v6 plays from disk too')

    const at = new URL(url)
    for (const path of ['/', '/calendar', '/videos', `/videos/${videoId}`, '/review/videos/another']) {
      await review.goto(`${at.origin}${path}`)
      if (review.url() !== url) throw new Error(`FAIL ${path} went to ${review.url()}`)
    }
    expect(true, 'every other address on it, such as /calendar, comes back to the review')
    const key = /'(vp_u1\.[^']+)'/.exec(command)![1]
    const html = await review.content()
    const cookies = (await context.cookies()).map((c) => c.name)
    expect(!requests.some((r) => r.includes(key)) && !html.includes(key) && cookies.every((name) => name.startsWith('ph_')), "the browser never gets the key, or a cookie but PostHog's own", { cookies, inRequests: requests.some((r) => r.includes(key)), inHtml: html.includes(key) })
    // The key itself, taken from the command and used on the site.
    const secret = (await w.call('create_video', { title: 'Another video' })).video as { id: string }
    const withKey = (path: string) => fetch(`${w.base}${path}`, { headers: { 'x-glendy-review-key': key, accept: 'text/html' }, redirect: 'manual' })
    const statuses = await Promise.all([withKey(`/review/videos/${videoId}`), withKey(`/review/videos/${secret.id}`), withKey(`/videos/${videoId}`), withKey('/calendar')]).then((all) => all.map((r) => r.status))
    expect(statuses[0] === 200 && statuses[1] === 404 && statuses.slice(2).every((s) => s === 307), 'its key opens this video, not the other one of the same creator, and logs in nowhere', statuses)
    const uploads = await Promise.all([proof[0], spare].map(async ({ fileId }) => (await withKey(`/api/video-files/attachment/${fileId}`)).status))
    expect(uploads.join() === '200,404', "it opens a file on this video's comments, and no other upload", uploads)
    expect((await fetch(url.replace(at.origin, w.base))).status === 404, 'without a key the site has no such page')

    await page.goto(`${w.base}/videos/${secret.id}`)
    await hydrated(page, 'main button')
    const fresh = await openPrompt()
    await fresh.copy.click()
    await fresh.dialog.getByRole('button', { name: 'Copied' }).waitFor()
    await page.screenshot({ path: join(OUT, 'edit-6-no-draft.png') })
    const firstCut = await clipboard()
    expect(firstCut.includes(secret.id) && firstCut.includes('make the first cut'), 'a video with no draft has the button too, and its prompt covers the first cut', firstCut)

    console.log('\nThumbnails and cover photos')
    // The run makes more calls than a week of the free tier has.
    d1Rows(`DELETE FROM agent_call_free_weekly_usage WHERE user_id = 'vp_u1'`)
    const thumbnailsFrom = Date.now()
    const panel = page.getByRole('tabpanel')
    const newThumbnail = async () => {
      await panel.getByRole('button', { name: 'New thumbnail/cover photo' }).click()
      const dialog = page.getByRole('dialog', { name: 'New thumbnail/cover photo' })
      await dialog.getByText('Horizontal').waitFor()
      return dialog
    }
    await page.goto(made.url)
    await hydrated(page, 'main button')
    await tab(page, 'Thumbnails')
    await panel.getByText('No thumbnails or cover photos yet.').waitFor()
    const wide = await newThumbnail()
    expect((await wide.getByRole('radio', { checked: true }).count()) === 0 && (await wide.getByRole('button', { name: 'Copy prompt' }).count()) === 0, 'New thumbnail/cover photo has no shape chosen, and no prompt until one is')
    await page.screenshot({ path: join(OUT, 'thumbnails-1-shape.png') })
    await wide.getByText('Horizontal').click()
    await wide.getByRole('button', { name: 'Copy prompt' }).click()
    await wide.getByRole('button', { name: 'Copied' }).waitFor()
    await page.screenshot({ path: join(OUT, 'thumbnails-2-prompt.png') })
    const forWide = await clipboard()
    const wideArgs = JSON.parse(/create_video_thumbnail (\{.*?\})/.exec(forWide)?.[1] ?? '{}') as { videoId: string; aspect: string; requestId: string }
    expect(wideArgs.videoId === videoId && wideArgs.aspect === '16:9', 'the copied prompt names the video and 16:9', wideArgs)
    expect(d1Rows('SELECT count(*) AS n FROM carousel')[0].n === 0, 'and copying it makes nothing')

    type Board = { url: string; carousel: { id: string } }
    const boardFor = async (args: object) => (await w.call('create_video_thumbnail', args)) as unknown as Board
    const closeUps = await boardFor({ ...wideArgs, title: 'Launch close-ups' })
    expect((await boardFor({ ...wideArgs, title: 'Launch close-ups' })).carousel.id === closeUps.carousel.id, 'its create_video_thumbnail makes a board, once for a prompt pasted twice')
    const { uploads: [stillUpload] } = (await w.call('request_media_upload', { files: [{ fileName: 'still.jpg', contentType: 'image/jpeg', size: sizeOf(photo) }] })) as unknown as { uploads: { uploadUrl: string; headers: Record<string, string>; uploadToken: string }[] }
    await fetch(stillUpload.uploadUrl, { method: 'PUT', headers: stillUpload.headers, body: new Uint8Array(readFileSync(photo)) })
    const { results: [{ uploadId: photoId }] } = (await w.call('finalize_media_upload', { uploadTokens: [stillUpload.uploadToken] })) as unknown as { results: { uploadId: string }[] }
    const words = (text: string, y: number, size: number) => ({ type: 'text', text, x: 0.06, y, w: 0.88, rotation: 0, opacity: 1, background: null, font: 'Inter', size, weight: 800, color: '#ffffff', align: 'left', outline: null })
    /** Designs one frame for each text on the board, and puts the first `keep` on the video in the way the tool describes. */
    const designs = async ({ carousel: { id: carouselId } }: Board, texts: string[], keep: number, layers: object[] = []) => {
      const [empty] = (await w.call('get_carousel', { carouselId })).slots as string[]
      const { frameIds } = (await w.call('create_frame', { carouselId, frames: texts.map((text, i) => ({ background: ['#18181b', '#1d4ed8', '#9f1239'][i], layers: [...layers, words(text, 0.3, 0.13)] })) })) as unknown as { frameIds: string[] }
      const put = async () => w.call('update_carousel', { carouselId, ops: [...frameIds.slice(0, keep).map((slideId, toIndex) => ({ op: 'slide.link', slideId, toIndex, swap: false })), { op: 'slide.remove', slideId: empty }] })
      return { frameIds: frameIds.slice(0, keep), put }
    }
    const thumbnails = async () => (await w.call('get_video', { videoId })).thumbnails as { title: string; aspect: string; frameIds: string[]; url: string }[]
    const kept = await designs(closeUps, ['Day one', 'It broke', 'We shipped'], 2, [{ type: 'photo', photoId, x: 0.6836, y: 0, w: 0.3164, h: 0.5625, rotation: 0, opacity: 1, crop: { cx: 0.5, cy: 0.5, zoom: 1 } }])
    expect((await thumbnails())[0].frameIds.length === 0, 'three ideas on the board: none is on the video before the creator picks')
    await wide.getByRole('button', { name: 'Close' }).click()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await panel.getByText('In progress').waitFor()
    await page.screenshot({ path: join(OUT, 'thumbnails-3-in-progress.png') })
    expect(true, 'the open page shows the board, in progress, once the creator comes back to it')
    await kept.put()

    const tallDialog = await newThumbnail()
    await tallDialog.getByRole('button', { name: 'Other shape' }).click()
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(OUT, 'thumbnails-2b-other-shape.png') })
    expect((await tallDialog.getByRole('radio', { checked: true }).count()) === 0 && (await tallDialog.getByRole('button', { name: 'Copy prompt' }).count()) === 1, 'Other shape offers any size, and its prompt')
    await tallDialog.getByText('Vertical').click()
    await tallDialog.getByRole('button', { name: 'Copy prompt' }).click()
    await tallDialog.getByRole('button', { name: 'Copied' }).waitFor()
    const tallArgs = JSON.parse(/create_video_thumbnail (\{.*?\})/.exec(await clipboard())?.[1] ?? '{}') as { aspect: string; requestId: string }
    expect(tallArgs.aspect === '9:16' && tallArgs.requestId !== wideArgs.requestId, 'a second prompt, for 9:16, is for another board', tallArgs)
    const cover = await boardFor({ ...tallArgs, title: 'Reel cover' })
    const coverKept = await designs(cover, ['Launch day'], 1)
    await coverKept.put()
    await tallDialog.getByRole('button', { name: 'Close' }).click()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await panel.getByRole('link', { name: 'Open Reel cover, thumbnail 1' }).waitFor()
    await panel.getByRole('link', { name: 'Open Launch close-ups, thumbnail 2' }).waitFor()
    await page.waitForTimeout(1500)
    await page.screenshot({ path: join(OUT, 'thumbnails-4-tab.png') })
    const listedBoards = await thumbnails()
    expect(JSON.stringify(listedBoards.map((b) => [b.title, b.aspect, b.frameIds])) === JSON.stringify([['Launch close-ups', '16:9', kept.frameIds], ['Reel cover', '9:16', coverKept.frameIds]]), 'two boards, one with two thumbnails and one with one, on the page under their names and in get_video', listedBoards)
    await page.setViewportSize({ width: 390, height: 844 })
    await panel.getByRole('link', { name: 'Open Reel cover, thumbnail 1' }).scrollIntoViewIfNeeded()
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(OUT, 'thumbnails-5-phone.png') })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is no wider than a phone')
    await page.setViewportSize({ width: 1280, height: 900 })

    await panel.getByRole('button', { name: 'More for Launch close-ups' }).click()
    const [zip] = await Promise.all([page.waitForEvent('download', { timeout: 90_000 }), page.getByRole('menuitem', { name: 'Download' }).click()])
    const zipPath = join(OUT, 'thumbnails.zip')
    await zip.saveAs(zipPath)
    const zipped = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).trim().split('\n')
    expect(zipped.length === 2, 'Download gives a zip of the two thumbnails of the board', zipped)

    await page.goto(`${w.base}/videos`)
    await page.locator('main a', { hasText: 'Launch day vlog' }).getByText('Day one').waitFor()
    await page.waitForTimeout(1000)
    await page.screenshot({ path: join(OUT, 'thumbnails-6-videos.png') })
    expect(true, "the Videos page shows the video's first thumbnail")
    await page.goto(`${w.base}/carousels`)
    await hydrated(page, 'main button')
    expect((await page.getByText('Launch close-ups').count()) === 0 && ((await w.call('list_carousels', {})).carousels as object[]).length === 0, 'neither board is on the Carousels page or in list_carousels')
    const planned = await w.call('set_planned_day', { carouselId: cover.carousel.id, day: '2030-01-19' })
    expect(planned.error === 'video_thumbnail', 'set_planned_day refuses one: video_thumbnail', planned)

    await page.goto(made.url)
    await hydrated(page, 'main button')
    await tab(page, 'Thumbnails')
    await panel.getByRole('link', { name: 'Open Reel cover, thumbnail 1' }).click()
    await page.waitForURL(cover.url)
    await page.getByText('Launch day').first().waitFor()
    await page.waitForTimeout(1500)
    await page.screenshot({ path: join(OUT, 'thumbnails-7-board.png') })
    await page.getByRole('link', { name: 'Back to the video' }).click()
    await panel.getByRole('heading', { name: 'Reel cover', exact: true }).waitFor()
    expect(page.url().startsWith(made.url), 'a thumbnail opens its board, whose back link leads to the Thumbnails tab again')
    await panel.getByRole('button', { name: 'More for Reel cover' }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await page.screenshot({ path: join(OUT, 'thumbnails-8-delete.png') })
    await page.getByRole('button', { name: 'Delete board' }).click()
    await panel.getByRole('heading', { name: 'Reel cover', exact: true }).waitFor({ state: 'detached' })
    expect((await thumbnails()).map((b) => b.title).join() === 'Launch close-ups', 'Delete, after a question, removes the board and leaves the other')
    const seconds = (Date.now() - thumbnailsFrom) / 1000
    const recording = page.video()
    await page.close()
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-sseof', String(-seconds), '-i', await recording!.path(), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(OUT, 'thumbnails.mp4')])

    await review.goto(url)
    await hydrated(review, 'main button')
    expect((await review.getByRole('tab', { name: /^Thumbnails/ }).count()) === 0, 'the review page has no Thumbnails tab')
    await review.getByLabel('Add a comment').fill('Still here')
    stopReviews()
    await review.getByText('This page lost its connection.').waitFor()
    await tab(review, 'Versions')
    await review.getByRole('link', { name: 'Held for two more seconds.' }).click()
    await review.waitForTimeout(500)
    await tab(review, 'Comments')
    expect((await review.getByLabel('Add a comment').inputValue()) === 'Still here', 'with its server gone, the page says so and keeps the text, also when the version is clicked')
    await review.screenshot({ path: join(OUT, 'review-4-disconnected.png') })
    const back = await run((await reviewOf(videoId, [])).command)
    await review.getByText('This page lost its connection.').waitFor({ state: 'detached' })
    expect(back === url, 'opened again it has the same URL, and the open page goes on')
    await context.close()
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
  expect(((await w.call('list_videos', {})).videos as object[]).length === 1 && ((await w.call('list_videos', { status: 'archived' })).videos as object[]).length === 1, 'update_video archives it, and list_videos finds it only as archived')

  console.log(`\nALL PASS: ${checks} checks. Screenshots in ${OUT}`)
} catch (error) {
  writeFileSync(join(OUT, 'server.log'), w.log())
  console.error(`${String(error)}\nserver log: ${join(OUT, 'server.log')}`)
  process.exitCode = 1
} finally {
  stopReviews()
  w.stop()
  posthog.close()
}
process.exit()
