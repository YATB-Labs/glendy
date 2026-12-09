// A stand-in for the Apify API (start a run, check it, read its dataset) and for the CDN the scraped files live on,
// for local development and verify:flow. Every video post scrapes to scripts/fixtures/talking.mp4, a 17 s clip with
// speech, so a local conversion transcribes and storyboards real media. A TikTok `/photo/` URL scrapes to a
// slideshow, an Instagram `/p/` URL to a 3-image carousel, and a URL containing `private` to Apify's not-found item.
// Point APIFY_API_ORIGIN in .dev.vars at it. Usage: npm run fake:apify
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { FAKE_COVER } from './fake-tiktok.ts'

export const FAKE_APIFY_PORT = Number(process.env.FAKE_PORT_BASE ?? 3100) + 3
const VIDEO = readFileSync(fileURLToPath(new URL('./fixtures/talking.mp4', import.meta.url)))
const origin = `http://localhost:${FAKE_APIFY_PORT}`

type Run = { id: string; actor: string; url: string; polls: number }

function item(actor: string, url: string) {
  if (url.includes('private')) return { error: 'Post not found or private', url }
  const cover = `${origin}/__fake/cover.png`
  const video = `${origin}/__fake/talking.mp4`
  if (actor === 'shu8hvrXbJbY3Eb9W') {
    const about = { ownerUsername: 'daily.design.tips', caption: '5 layout rules I never break' }
    if (url.includes('/p/')) {
      return { type: 'Sidecar', url, ...about, displayUrl: cover, childPosts: [1, 2, 3].map(() => ({ type: 'Image', displayUrl: cover })) }
    }
    return { type: 'Video', url, ...about, videoUrl: video, displayUrl: cover, videoDuration: 17, dimensionsWidth: 360, dimensionsHeight: 640 }
  }
  const about = { authorMeta: { name: url.match(/@([\w.-]+)/)?.[1] ?? 'creator' }, text: 'Why your carousel needs one idea' }
  if (url.includes('/photo/')) {
    return { isSlideshow: true, webVideoUrl: url, ...about, slideshowImageLinks: [{ downloadLink: cover }, { downloadLink: cover }], videoMeta: { coverUrl: cover } }
  }
  return { isSlideshow: false, webVideoUrl: url, ...about, mediaUrls: [video], videoMeta: { coverUrl: cover, duration: 17, width: 360, height: 640 } }
}

export function startFakeApify(port = FAKE_APIFY_PORT): Promise<Server> {
  const runs = new Map<string, Run>()
  const view = (run: Run) => ({
    data: { id: run.id, status: run.polls > 0 ? 'SUCCEEDED' : 'RUNNING', defaultDatasetId: `ds-${run.id}`, usageTotalUsd: 0.0042 },
  })

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', origin)
    const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    void (async () => {
      const act = url.pathname.match(/^\/v2\/acts\/([^/]+)\/runs$/)
      if (req.method === 'POST' && act) {
        const input = JSON.parse(await text(req)) as { postURLs?: string[]; directUrls?: string[] }
        const run = { id: `run-${runs.size + 1}`, actor: decodeURIComponent(act[1]), url: (input.postURLs ?? input.directUrls ?? [''])[0], polls: 0 }
        runs.set(run.id, run)
        return json(201, view(run))
      }
      const poll = url.pathname.match(/^\/v2\/actor-runs\/([^/]+)$/)
      if (poll && runs.has(poll[1])) {
        const run = runs.get(poll[1])!
        run.polls++
        return json(200, view(run))
      }
      const dataset = url.pathname.match(/^\/v2\/datasets\/ds-([^/]+)\/items$/)
      if (dataset && runs.has(dataset[1])) {
        const run = runs.get(dataset[1])!
        return json(200, [item(run.actor, run.url)])
      }
      if (url.pathname === '/__fake/talking.mp4') {
        return res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': VIDEO.length }).end(VIDEO)
      }
      if (url.pathname === '/__fake/cover.png') {
        return res.writeHead(200, { 'content-type': 'image/png', 'content-length': FAKE_COVER.length }).end(FAKE_COVER)
      }
      json(404, { error: { type: 'record-not-found' } })
    })().catch((error: unknown) => res.writeHead(500).end(String(error)))
  })
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startFakeApify()
  console.log(`Fake Apify on ${origin}`)
}
