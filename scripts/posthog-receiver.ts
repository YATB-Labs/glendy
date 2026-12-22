// A local stand-in for PostHog's capture endpoint, for the verify scripts: it keeps every event posthog-js and
// posthog-node send, answers flags with none, and serves the extensions posthog-js lazy-loads from /static/.
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'

export type Event = { event: string; distinct_id?: string; properties: Record<string, unknown> }

export type Frame = { filename: string; function?: string; lineno: number; colno: number; chunk_id?: string }
/** An $exception's errors, the thrown one first, then its causes. */
export const exceptions = (e: Event) => e.properties.$exception_list as { type: string; value: string; stacktrace?: { frames: Frame[] } }[]

const decode = (body: Buffer, url: URL) => {
  if (body[0] === 0x1f && body[1] === 0x8b) return gunzipSync(body).toString('utf8')
  const text = body.toString('utf8')
  const form = new URLSearchParams(text).get('data')
  return form || url.searchParams.get('compression') === 'base64' ? Buffer.from(form ?? text, 'base64').toString('utf8') : text
}

export async function startReceiver() {
  const events: Event[] = []
  const seen = { requests: 0 }
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://receiver')
      res.setHeader('access-control-allow-origin', req.headers.origin ?? '*')
      res.setHeader('access-control-allow-credentials', 'true')
      res.setHeader('access-control-allow-headers', req.headers['access-control-request-headers'] ?? '*')
      if (req.method === 'OPTIONS') return res.writeHead(204).end()
      seen.requests++
      const asset = `node_modules/posthog-js/dist/${url.pathname.replace(/^\/static\/([\d.]+\/)?/, '')}`
      if (url.pathname.startsWith('/static/') && existsSync(asset)) return res.writeHead(200, { 'content-type': 'text/javascript' }).end(readFileSync(asset))
      // Without gzip, posthog-js sends JSON, whose CORS preflight the browser drops as a page unloads, and $pageleave with it.
      if (url.pathname.startsWith('/array/')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"supportedCompression":["gzip","gzip-js"]}')
      if (url.pathname.startsWith('/flags')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"flags":{},"featureFlags":{},"featureFlagPayloads":{},"errorsWhileComputingFlags":false}')
      const raw = chunks.length ? decode(Buffer.concat(chunks), url) : ''
      if (raw.trim().startsWith('{') || raw.trim().startsWith('[')) {
        const parsed = JSON.parse(raw) as Event | Event[] | { batch: Event[] }
        events.push(...(Array.isArray(parsed) ? parsed : 'batch' in parsed ? parsed.batch : [parsed]).filter((e) => e?.event))
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(url.pathname.startsWith('/i/v1') ? '{"results":{}}' : '{"status":1}')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, events, seen, close: () => server.close() }
}
