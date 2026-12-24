// Source maps end to end, with a local stand-in for PostHog: builds with the upload on, checks that every chunk's map was
// uploaded and none is left in the public folder, then runs that build, crashes the browser and the Worker, and maps the
// reported frames back to their source with the uploaded maps, as PostHog does. Port 3160, VERIFY_PORT to change. It
// replaces dist/ and deletes it at the end, because the build has the stand-in's address in it. Exits non-zero at the
// first failed check.
import { execFile, spawn } from 'node:child_process'
import { existsSync, globSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { SourceMap, type SourceMapPayload } from 'node:module'
import { promisify } from 'node:util'
import { gunzipSync, zstdDecompressSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { exceptions, startReceiver, type Event } from './posthog-receiver.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { d1Rows, hydrated, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3160'}`
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
installFakeDevVarsForVerify(BASE)
process.env.VERIFY_STATE ??= freshState(Date.now())

let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 600)}`}`)
  checks++
  console.log(`✓ ${what}`)
}

/** The part of PostHog's API that `hog sourcemap upload` calls. Keeps each uploaded map by its chunk id. */
const uploaded = new Map<string, SourceMapPayload>()
const upload = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const raw = Buffer.concat(chunks)
    const path = req.url ?? ''
    if (path === '/store') {
      const id = /name="key"\r\n\r\n([^\r\n]+)/.exec(raw.toString('latin1'))![1]
      // hog's envelope: a header, then zstd of [length, source, length, map].
      const packed = zstdDecompressSync(raw.subarray(raw.indexOf(Buffer.from([0x28, 0xb5, 0x2f, 0xfd])), raw.lastIndexOf('\r\n------')))
      const map = packed.subarray(8 + Number(packed.readBigUInt64LE(0)) + 8)
      uploaded.set(id, JSON.parse(map.toString('utf8')) as SourceMapPayload)
      return res.writeHead(204).end()
    }
    let answer: unknown = {}
    if (path.includes('/releases/')) answer = { id: '0197e6db-9a73-7b91-9e80-4e1b7158db5c', hash_id: 'local', created_at: '2026-01-01T00:00:00Z', version: 'local', project: 'glendy', metadata: null }
    if (path.includes('bulk_start_upload')) {
      const body = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw
      const { symbol_sets } = JSON.parse(body.toString('utf8')) as { symbol_sets: { chunk_id: string }[] }
      answer = { id_map: Object.fromEntries(symbol_sets.map(({ chunk_id }) => [chunk_id, { presigned_url: { url: `${uploadUrl}/store`, fields: { key: chunk_id } }, symbol_set_id: chunk_id }])) }
    }
    if (path.includes('bulk_finish_upload')) answer = { success: true }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
  })
})
await new Promise<void>((resolve) => upload.listen(0, '127.0.0.1', resolve))
const uploadUrl = `http://127.0.0.1:${(upload.address() as { port: number }).port}`
const receiver = await startReceiver()

/** Where a reported exception's frames come from, by the uploaded maps. */
const sources = (e: Event) =>
  exceptions(e).flatMap(({ stacktrace }) => stacktrace?.frames ?? []).flatMap((f) => {
    const map = f.chunk_id ? uploaded.get(f.chunk_id) : undefined
    const entry = map && new SourceMap(map).findEntry(f.lineno - 1, f.colno - 1)
    return entry && 'originalSource' in entry ? [`${entry.originalSource.replace(/^(\.\.\/)+/, '')}:${entry.originalLine + 1}`] : []
  })
const exception = (what: string, match: (e: Event) => boolean) =>
  until(`${what} to reach PostHog`, () => receiver.events.find((e) => e.event === '$exception' && match(e)) ?? null)

const env = {
  ...process.env,
  GLENDY_LOCAL_BINDINGS: '1',
  VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_local_receiver_only',
  VITE_PUBLIC_POSTHOG_HOST: receiver.url,
  HOG_HOST: uploadUrl,
  HOG_PROJECT_ID: '1',
  HOG_PERSONAL_API_KEY: 'phx_local_stand_in_only',
  HOG_NO_TELEMETRY: '1',
  DO_NOT_TRACK: '1',
}
let log = ''
let server: ReturnType<typeof spawn> | undefined
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-blink-features=AutomationControlled'] })
try {
  const built = await promisify(execFile)('npx', ['vite', 'build'], { env, maxBuffer: 64 * 1024 * 1024 })
  log = built.stdout + built.stderr
  const chunkId = (file: string) => /\/\/# chunkId=(\S+)/.exec(readFileSync(file, 'utf8'))?.[1]
  const hasSource = (file: string) => existsSync(`${file}.map`) && (JSON.parse(readFileSync(`${file}.map`, 'utf8')) as { sources: string[] }).sources.length > 0
  // Some chunks have no source to map: Rolldown's runtime helper, generated or re-export-only Worker modules, and a translation's Markdown text.
  const mapped = {
    client: globSync('dist/client/assets/*.js').filter((file) => !file.includes('/rolldown-runtime-')),
    Worker: globSync('dist/server/**/*.js').filter(hasSource),
  }
  for (const [name, files] of Object.entries(mapped)) {
    const missing = files.filter((file) => !uploaded.has(chunkId(file) ?? ''))
    expect(files.length > 0 && missing.length === 0, `every ${name} chunk with source (${files.length}) has a chunk id and an uploaded source map`, missing)
  }
  expect(globSync('dist/client/**/*.map').length === 0, 'no source map is left in the public dist/client')

  server = spawn('npx', ['vite', 'preview', '--port', new URL(BASE).port, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env })
  for (const s of [server.stdout, server.stderr]) s?.on('data', (d: Buffer) => (log += d))
  await until('the built Worker', () => fetch(`${BASE}/`).then((r) => (r.ok ? true : null), () => null), 60_000)

  d1Rows('ALTER TABLE mcp_oauth_grant RENAME TO mcp_oauth_grant_gone')
  const crashed = await fetch(`${BASE}/api/mcp`, { method: 'POST', headers: { authorization: `Bearer glendy_at_${'0'.repeat(48)}`, 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })
  const worker = sources(await exception('the Worker crash', (e) => e.properties.source === 'worker'))
  expect(crashed.status === 500 && worker.some((s) => s.startsWith('src/server/mcp/')), `a crash in the built Worker maps back to ${worker.find((s) => s.startsWith('src/'))}`, worker)

  const page = await (await browser.newContext({ userAgent: UA })).newPage()
  await page.goto(`${BASE}/privacy`)
  await hydrated(page, 'a')
  await page.evaluate(() => {
    history.pushState = () => {
      throw new Error('verify-source-maps browser error')
    }
  })
  await page.getByRole('link', { name: 'Terms of Service', exact: true }).click()
  const client = sources(await exception('the browser crash', (e) => JSON.stringify(e.properties).includes('verify-source-maps browser error')))
  expect(client.length > 0, `a crash in the built client maps back to ${client.at(-1)}`, client)
  console.log(`PASS: ${checks} checks`)
} catch (error) {
  console.error(log.split('\n').slice(-30).join('\n'))
  throw error
} finally {
  await browser.close()
  if (server?.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
  receiver.close()
  upload.close()
  rmSync('dist', { recursive: true, force: true })
  restoreDevVarsAfterVerify()
}
