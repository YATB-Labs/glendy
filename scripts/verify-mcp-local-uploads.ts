// Drives request_media_upload -> curl PUT -> finalize_media_upload as an external MCP client over JSON-RPC, against a fresh
// local Worker (`vite dev`, port 3143), which takes each PUT at its own signed URL into its local MEDIA bucket. Uploads
// a real JPEG and PNG from disk, reads them back (get_photo, list_uploads), puts one on a frame and renders it
// (get_frame), then runs the negative cases. Writes the previews to VERIFY_MEDIA; exits non-zero when a check fails.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { freshState } from './verify-state.ts'

restoreDevVarsAfterVerify()
if (!existsSync('.dev.vars')) throw new Error('Run `npm run env:pull` first: naming and list_uploads indexing call the real AI Gateway.')
const vars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string | undefined>
if (!vars.TOKEN_ENCRYPTION_KEY) throw new Error('TOKEN_ENCRYPTION_KEY is missing from .dev.vars. Run `npm run env:pull`.')
/** signUntil from src/server/signing.ts for the upload URL purpose, so the run can mint a URL that expires in a second. */
const signUploadUrl = (url: string, token: string, expires: number) => {
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(vars.TOKEN_ENCRYPTION_KEY as string, 'base64'), new Uint8Array(), 'glendy media upload put v1', 32))
  const signed = new URL(url)
  signed.search = new URLSearchParams({ expires: String(expires), sig: createHmac('sha256', key).update(`${token}.${expires}`).digest('base64url') }).toString()
  return signed.toString()
}

const PORT = process.env.VERIFY_PORT ?? '3143'
const BASE = `http://localhost:${PORT}`
const MCP_URL = `${BASE}/api/mcp`
// get_frame screenshots the render route at BETTER_AUTH_URL, so this run serves it: the real .dev.vars with only the
// origin changed, put back on exit.
copyFileSync('.dev.vars', '.dev.vars.verify-backup')
chmodSync('.dev.vars.verify-backup', 0o600)
writeFileSync('.dev.vars', readFileSync('.dev.vars', 'utf8').replace(/^BETTER_AUTH_URL=.*$/m, `BETTER_AUTH_URL=${BASE}`), { mode: 0o600 })
const OUT_DIR = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-local-uploads-${Date.now()}`)
mkdirSync(OUT_DIR, { recursive: true })
const JPEG = resolve('.wrangler/starter-styles/scrapbook-editorial/v3/slide-02.jpg')
const PNG = resolve('public/brand/glendy-1024.png')

const stateDir = (process.env.VERIFY_STATE ??= freshState(Date.now()))
const tokens = { ada: `glendy_at_${randomBytes(24).toString('hex')}`, ben: `glendy_at_${randomBytes(24).toString('hex')}` }
const hash = (t: string) => createHash('sha256').update(t).digest('hex')
const future = Date.now() + 3600_000
const seed = `
INSERT INTO user (id, name, email, email_verified) VALUES ('lu_u1', 'Ada', 'ada-lu@example.com', 1), ('lu_u2', 'Ben', 'ben-lu@example.com', 1);
INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('lu_b1', 'lu_u1', 'Ada Studio', 1), ('lu_b2', 'lu_u1', 'Ada Side Project', 2), ('lu_b3', 'lu_u2', 'Ben Studio', 1);
INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('lu_client', 'Verify', '["http://127.0.0.1:9999/cb"]');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('lu_g1', 'lu_u1', 'lu_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${hash(tokens.ada)}', ${future}, '${hash(tokens.ada)}r', ${future}),
  ('lu_g2', 'lu_u2', 'lu_client', '127.0.0.1:9999', 'mcp', '${MCP_URL}', '${hash(tokens.ben)}', ${future}, '${hash(tokens.ben)}r', ${future});`
execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', seed], { stdio: 'ignore' })
// Remote bindings: list_uploads needs Glendy's real analysis (AI Gateway) and Vectorize index.
const server = spawn('npx', ['vite', 'dev', '--port', PORT, '--strictPort'], { stdio: 'ignore', detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '', VERIFY_STATE: stateDir } })

type Block = { type: string; data?: string; mimeType?: string }
type Upload = { fileName: string; uploadToken: string; uploadUrl: string; headers: Record<string, string>; expiresAt: string }
type Finalized = { uploadToken: string; ok: boolean; uploadId?: string; brandId?: string; error?: string }
const rpc = async (token: string, method: string, params: Record<string, unknown> = {}) => {
  const res = await fetch(MCP_URL, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return ((await res.json()) as { result: { structuredContent: Record<string, unknown>; content: Block[]; isError: boolean; tools?: { name: string; description: string }[] } }).result
}
const redact = (text: string) => text.replace(/sig=[\w-]+/g, 'sig=…')
const call = async (name: string, args: Record<string, unknown>, token = tokens.ada) => {
  const out = await rpc(token, 'tools/call', { name, arguments: args })
  console.log(`tools/call ${name} ${redact(JSON.stringify(args))}\n  -> ${redact(JSON.stringify(out.structuredContent)).slice(0, 600)}`)
  return out
}
const expect = (ok: boolean, what: string) => {
  if (!ok) throw new Error(`FAILED: ${what}`)
  console.log(`PASS ${what}`)
}
/** Runs a curl PUT and returns its HTTP status. */
const curl = (args: string[]) => spawnSync('curl', ['-sS', '-o', '/dev/null', '-w', '%{http_code}', ...args], { encoding: 'utf8' }).stdout.trim()
const putArgs = (u: Upload, file: string, headers = u.headers) => ['-X', 'PUT', ...Object.entries(headers).flatMap(([k, v]) => ['-H', `${k}: ${v}`]), '--upload-file', file, u.uploadUrl]
const file = (path: string, contentType: string) => ({ fileName: path, contentType, size: statSync(path).size })
const request = async (files: (ReturnType<typeof file> & { name?: string })[], extra: Record<string, unknown> = {}) => {
  const out = (await call('request_media_upload', { files, ...extra })).structuredContent as { ok: boolean; brandId: string; uploads: Upload[]; curlExample: string }
  if (!out.ok) throw new Error(`request_media_upload failed: ${JSON.stringify(out)}`)
  return out
}
const finalize = async (uploadTokens: string[], token = tokens.ada) => ((await call('finalize_media_upload', { uploadTokens }, token)).structuredContent as { results: Finalized[] }).results

try {
  for (let i = 0; i < 200; i++) if (await fetch(`${BASE}/`).then((r) => r.ok, () => false)) break; else await new Promise((r) => setTimeout(r, 300))
  const tools = (await rpc(tokens.ada, 'tools/list')).tools ?? []
  expect(['request_media_upload', 'finalize_media_upload', 'upload_media'].every((n) => tools.some((t) => t.name === n)), 'tools/list: request_media_upload, finalize_media_upload and upload_media')
  expect(tools.find((t) => t.name === 'upload_media')?.description.includes('request_media_upload -> PUT the file with curl -> finalize_media_upload') === true, 'upload_media points local files at the request -> PUT -> finalize flow')

  // 1. The happy path: a real JPEG and PNG from disk, PUT with curl, finalized into the brand's Uploads.
  const { uploads, curlExample, brandId } = await request([file(JPEG, 'image/jpeg'), { ...file(PNG, 'image/png'), name: 'Glendy mascot' }])
  expect(brandId === 'lu_b1' && uploads.length === 2 && uploads.every((u) => u.headers['content-length'] && new Date(u.expiresAt).getTime() - Date.now() <= 15 * 60_000), 'request_media_upload: one 15-minute PUT URL per file for the first brand')
  console.log(`curlExample: ${redact(curlExample)}`)
  const ran = spawnSync('sh', ['-c', `${curlExample} -o /dev/null -w '%{http_code}'`], { encoding: 'utf8' })
  expect(ran.status === 0 && ran.stdout.trim() === '200', `curlExample run as given uploads the JPEG (HTTP ${ran.stdout.trim()})`)
  expect(curl(putArgs(uploads[1], PNG)) === '200', 'curl PUT of the PNG with the returned headers: HTTP 200')
  const first = await finalize(uploads.map((u) => u.uploadToken))
  expect(first.every((r) => r.ok && r.brandId === 'lu_b1' && r.uploadId?.startsWith('as_')), 'finalize_media_upload: both files land in lu_b1 with an uploadId')
  const again = await finalize(uploads.map((u) => u.uploadToken))
  expect(JSON.stringify(again) === JSON.stringify(first), 'finalize_media_upload again returns the same uploadIds')
  const [jpegId, pngId] = first.map((r) => r.uploadId as string)

  for (const [label, uploadId] of [['jpeg', jpegId], ['png', pngId]] as const) {
    const got = await rpc(tokens.ada, 'tools/call', { name: 'get_photo', arguments: { photoId: uploadId } })
    const image = got.content[1]
    const bytes = Buffer.from(image?.data ?? '', 'base64')
    expect(!got.isError && image?.type === 'image' && bytes[0] === 0xff && bytes[1] === 0xd8, `get_photo(${label}) returns the image (${bytes.length} byte JPEG preview)`)
    writeFileSync(join(OUT_DIR, `get_photo-${label}.jpg`), bytes)
  }

  const carouselId = ((await call('create_carousel', { brandId: 'lu_b1', title: 'Local uploads' })).structuredContent.carousel as { id: string }).id
  const listed = ((await call('list_uploads', { carouselId, query: null })).structuredContent.uploads as { uploadId: string; name: string }[]).map((u) => u.uploadId)
  expect(listed.includes(jpegId) && listed.includes(pngId), 'list_uploads (newest) lists both uploads')
  let found: string[] = []
  for (let i = 0; i < 60 && !found.includes(pngId); i++) {
    await new Promise((r) => setTimeout(r, 3000))
    found = ((await call('list_uploads', { carouselId, query: 'Glendy mascot' })).structuredContent.uploads as { uploadId: string }[] | undefined)?.map((u) => u.uploadId) ?? []
  }
  expect(found.includes(pngId), 'list_uploads finds the PNG by meaning once Glendy has indexed it')

  const frame = (await call('create_frame', {
    carouselId,
    batchId: crypto.randomUUID(),
    frames: [
      {
        background: '#ffffff',
        layers: [
          { type: 'photo', x: 0, y: 0, w: 1, h: 0.5, opacity: 1, photoId: jpegId, crop: { cx: 0.5, cy: 0.5, zoom: 1 } },
          { type: 'photo', x: 0.25, y: 0.5, w: 0.5, h: 0.4, opacity: 1, photoId: pngId, crop: { cx: 0.5, cy: 0.5, zoom: 1 } },
        ],
      },
    ],
  })).structuredContent as { frameIds: string[] }
  expect(Boolean(frame.frameIds?.[0]), 'create_frame takes both uploadIds as photoIds')
  const preview = await rpc(tokens.ada, 'tools/call', { name: 'get_frame', arguments: { carouselId, frameId: frame.frameIds[0] } })
  const previewBytes = Buffer.from(preview.content[1]?.data ?? '', 'base64')
  if (preview.isError) console.log(`get_frame -> ${JSON.stringify(preview.structuredContent)}`)
  expect(!preview.isError && previewBytes[0] === 0xff && previewBytes.length > 5000, `get_frame renders the frame (${previewBytes.length} byte JPEG)`)
  writeFileSync(join(OUT_DIR, 'get_frame.jpg'), previewBytes)

  // A full batch of 20 in one call (each row binds 12 parameters, so one multi-row insert would pass D1's 100).
  const batch = await request(Array.from({ length: 20 }, () => file(PNG, 'image/png')))
  expect(batch.uploads.length === 20, 'request_media_upload takes 20 files in one call')
  expect(batch.uploads.every((u) => curl(putArgs(u, PNG)) === '200'), 'curl PUT of all 20: HTTP 200')
  const batchDone = await finalize(batch.uploads.map((u) => u.uploadToken))
  expect(batchDone.length === 20 && batchDone.every((r) => r.ok), 'finalize_media_upload: all 20 land with an uploadId')

  // 2. Negative cases.
  const svg = await call('request_media_upload', { files: [{ fileName: 'logo.svg', contentType: 'image/svg+xml', size: 100 }] })
  expect(svg.isError && svg.structuredContent.error === 'invalid_input', 'wrong content type: request_media_upload refuses image/svg+xml')
  const big = await call('request_media_upload', { files: [{ fileName: 'huge.jpg', contentType: 'image/jpeg', size: 10 * 1024 * 1024 + 1 }] })
  expect(big.isError && big.structuredContent.error === 'invalid_input', 'too large: request_media_upload refuses a file over 10 MiB')

  const corrupt = join(OUT_DIR, 'corrupt.jpg')
  writeFileSync(corrupt, readFileSync(JPEG).subarray(0, 4000))
  const renamed = join(OUT_DIR, 'notes.jpg')
  writeFileSync(renamed, 'These are meeting notes, renamed to .jpg.\n'.repeat(20))
  const bad = await request([file(JPEG, 'image/jpeg'), file(JPEG, 'image/jpeg'), file(JPEG, 'image/jpeg'), file(corrupt, 'image/jpeg'), file(renamed, 'image/jpeg'), file(PNG, 'image/png')], { carouselId })
  const [wrongType, wrongSize, expiring, corruptU, renamedU, theirs] = bad.uploads
  expect(curl(putArgs(wrongType, JPEG, { ...wrongType.headers, 'content-type': 'image/png' })) === '415', 'wrong content type: the URL refuses a PUT whose content-type differs from the declared one (415)')
  expect(curl(putArgs(wrongSize, PNG, { 'content-type': 'image/jpeg' })) === '400', 'size mismatch: the URL refuses a PUT of a file whose size differs from the declared one (400)')
  const forged = new URL(expiring.uploadUrl)
  forged.searchParams.set('sig', 'AAAA')
  expect(curl(putArgs({ ...expiring, uploadUrl: forged.toString() }, JPEG)) === '403', 'forged signature: the URL refuses a PUT (403)')
  const short = signUploadUrl(expiring.uploadUrl, expiring.uploadToken, Math.floor(Date.now() / 1000) + 1)
  await new Promise((r) => setTimeout(r, 2500))
  expect(curl(putArgs({ ...expiring, uploadUrl: short }, JPEG)) === '403', 'expired URL: the URL refuses a PUT after it expires (403)')
  expect(curl(putArgs(corruptU, corrupt)) === '200' && curl(putArgs(renamedU, renamed)) === '200' && curl(putArgs(theirs, PNG)) === '200', 'the corrupt JPEG, the renamed text file and the PNG upload (200)')

  const pending = ((await call('list_uploads', { carouselId, query: null })).structuredContent.uploads as { uploadId: string }[]).map((u) => u.uploadId)
  expect(bad.uploads.every((u) => !pending.includes(u.uploadToken)), 'list_uploads shows no upload before it is finalized')
  const stolen = await finalize([theirs.uploadToken], tokens.ben)
  expect(stolen[0]?.error === 'not_found', "reused token across brands: Ben can't finalize Ada's token into his brand (not_found)")
  const results = await finalize(bad.uploads.map((u) => u.uploadToken))
  const outcome = results.map((r) => (r.ok ? `ok:${r.brandId}` : r.error))
  expect(
    JSON.stringify(outcome) === JSON.stringify(['not_uploaded', 'not_uploaded', 'not_uploaded', 'invalid_image', 'invalid_image', 'ok:lu_b1']),
    `one finalize, per-file results: ${outcome.join(', ')} (refused PUTs never staged; corrupt and renamed files rejected; the PNG lands in the carousel's brand)`,
  )
  expect(curl(putArgs(theirs, PNG)) === '409', 'a finalized upload refuses another PUT, so nothing replaces a checked file (409)')
  const b2 = await request([file(PNG, 'image/png')], { brandId: 'lu_b2' })
  expect(curl(putArgs(b2.uploads[0], PNG)) === '200' && (await finalize([b2.uploads[0].uploadToken]))[0]?.brandId === 'lu_b2', "a token minted for Ada's second brand lands only in that brand")

  console.log(`previews in ${OUT_DIR}`)
  console.log('ALL PASS')
} finally {
  if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  restoreDevVarsAfterVerify()
}
