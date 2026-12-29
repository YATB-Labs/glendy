// Serves the review page of one Glendy video on this computer, with its files played from disk. An agent runs it with the
// command that request_video_review returns:
//   node video-review.mjs <site> <videoId> <key> [<fileId> <path>]...
// It prints the page's URL, and leaves a server running that only this computer can reach. The server passes requests on to
// the site with the key, which opens this one video and nothing else, and ends when the key does, after a day. To end it
// sooner, delete the video's folder in ~/.glendy/reviews. No dependencies: plain Node 18 or later.
import { spawn } from 'node:child_process'
import { createReadStream, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { homedir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream'
import { fileURLToPath } from 'node:url'

const FIRST_PORT = 4777
const PING = '/__review'
const TYPES = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif',
}

// What is known of a video, in a folder of its own: `key` (the site and the key) from the last command, `server` (its port and
// process) from the server, and `files/<fileId>` for each file. No two writers share one, so commands can run at once.
const folder = (videoId) => join(homedir(), '.glendy', 'reviews', videoId)
function read(videoId, name) {
  try {
    return JSON.parse(readFileSync(join(folder(videoId), name), 'utf8'))
  } catch {
    return null
  }
}
/** Only for this user's eyes, and whole: the server reads it at any time. */
function save(videoId, name, value) {
  const file = join(folder(videoId), name)
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
  writeFileSync(`${file}.${process.pid}~`, JSON.stringify(value), { mode: 0o600 })
  renameSync(`${file}.${process.pid}~`, file)
}
const live = (access) => access && Number(access.key.split('.')[2]) * 1000 > Date.now()

function fileAt(path) {
  try {
    const stat = statSync(path)
    return stat.isFile() ? { path, size: stat.size, changed: stat.mtimeMs } : null
  } catch {
    return null
  }
}
/** The files still as they were when given. A later cut written over one is not that version any more. */
function onDisk(videoId) {
  const found = new Map()
  let ids = []
  try {
    ids = readdirSync(join(folder(videoId), 'files')).filter((id) => !id.endsWith('~'))
  } catch {
    // None given.
  }
  for (const id of ids) {
    const given = read(videoId, join('files', id))
    const now = given && fileAt(given.path)
    if (now && now.size === given.size && now.changed === given.changed) found.set(id, now)
  }
  return found
}

function sendFile(req, res, { path, size }) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
  const partial = range && (range[1] || range[2])
  // "bytes=-500" is the last 500 bytes.
  const start = !partial ? 0 : range[1] ? Number(range[1]) : Math.max(size - Number(range[2]), 0)
  const end = partial && range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (partial && start > end) return res.writeHead(416, { 'content-range': `bytes */${size}` }).end()
  res.writeHead(partial ? 206 : 200, {
    'content-type': TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream',
    'content-length': size && end - start + 1,
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    // Opened by itself, a file runs no script.
    'content-security-policy': "default-src 'none'; sandbox",
    'x-content-type-options': 'nosniff',
    ...(partial && { 'content-range': `bytes ${start}-${end}/${size}` }),
    ...(/[?&]download=1/.test(req.url) && { 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(basename(path))}` }),
  })
  if (!size || req.method === 'HEAD') return res.end()
  // Not pipe(), which leaves the file open when the player seeks elsewhere.
  pipeline(createReadStream(path, { start, end }), res, () => {})
}

function serve(videoId) {
  const page = `/review/videos/${encodeURIComponent(videoId)}`
  let port = read(videoId, 'server')?.port ?? FIRST_PORT
  const server = http.createServer((req, res) => {
    const access = read(videoId, 'key')
    if (!live(access)) return res.writeHead(410).end('This review has ended. Ask your AI agent to open it again.')
    const self = `http://localhost:${port}`
    const path = req.url.split('?')[0]
    const refuse = (status) => res.writeHead(status).end()
    // Another site can point its own name at this address. Its page would ask under that name.
    if (req.headers.host !== `localhost:${port}`) return refuse(421)
    if (!req.url.startsWith('/')) return refuse(400)
    if (path === PING) return res.end(videoId)
    const { origin, 'sec-fetch-site': site, 'sec-fetch-dest': dest } = req.headers
    const file = /^\/api\/video-files\/(?:asset|draft|attachment)\/([^/]+)(\/poster)?$/.exec(path)
    // Safari asks for a download as if it opened a page.
    const downloads = file && site === 'same-origin'
    const opensPage = !downloads && req.method === 'GET' && (dest ? /^(document|iframe|frame)$/.test(dest) : (req.headers.accept ?? '').includes('text/html'))
    if (opensPage && path !== page) return res.writeHead(302, { location: page }).end()
    // Only its own page gets to use the key.
    if (!opensPage && ((site && site !== 'same-origin') || (origin && origin !== self))) return refuse(403)
    if (req.method !== 'GET' && req.method !== 'HEAD' && !path.startsWith('/_serverFn/')) return refuse(404)
    if (path.startsWith('/api/') && !file) return refuse(404)
    const files = onDisk(videoId)
    if (file && !file[2] && files.has(file[1])) return sendFile(req, res, files.get(file[1]))

    const upstream = new URL(access.site)
    const headers = { ...req.headers, host: upstream.host, 'x-glendy-review-key': access.key, 'x-glendy-on-disk': [...files.keys()].join(',') }
    delete headers.cookie
    // Between the browser and this server only, and Node throws when it can't keep the promise.
    delete headers.trailer
    if (origin) headers.origin = upstream.origin
    if (headers.referer?.startsWith(self)) headers.referer = upstream.origin + headers.referer.slice(self.length)
    const passOn = (answer) => {
      const back = { ...answer.headers }
      delete back['set-cookie']
      if (back.location?.startsWith(upstream.origin)) back.location = self + back.location.slice(upstream.origin.length)
      res.writeHead(answer.statusCode, back)
      pipeline(answer, res, () => {})
    }
    let out
    try {
      out = (upstream.protocol === 'https:' ? https : http).request(upstream.origin + req.url, { method: req.method, headers }, passOn)
    } catch {
      // Node takes some requests in that it won't send.
      return refuse(400)
    }
    out.on('error', () => (res.headersSent ? res.destroy() : refuse(502)))
    res.on('close', () => out.destroy())
    req.pipe(out)
  })
  server.on('error', async (error) => {
    if (error.code !== 'EADDRINUSE') throw error
    // Two commands at once start two servers. The second stops here.
    if ((await servedOn(port)) === videoId) process.exit()
    server.listen(++port, '127.0.0.1')
  })
  server.on('listening', () => save(videoId, 'server', { port, pid: process.pid }))
  server.listen(port, '127.0.0.1')
  setInterval(() => live(read(videoId, 'key')) || process.exit(), 60_000)
}

/** The video a review server on the port is for. */
const servedOn = (port) =>
  new Promise((done) => {
    const req = http.get({ host: '127.0.0.1', port, path: PING, headers: { host: `localhost:${port}` }, timeout: 1000 }, (res) => {
      let body = ''
      res.on('data', (chunk) => (body += chunk)).on('end', () => done(res.statusCode === 200 ? body : null))
    })
    req.on('timeout', () => req.destroy()).on('error', () => done(null))
  })

async function open([site, videoId, key, ...files]) {
  const isId = (id) => /^[\w-]+$/.test(id)
  if (!key || !isId(videoId) || !/^https?:$/.test(new URL(site).protocol)) throw new Error('Use the command that request_video_review returned.')
  const given = []
  for (let i = 0; i < files.length; i += 2) {
    const file = fileAt(resolve(files[i + 1]))
    if (!file || !isId(files[i])) throw new Error(`No file at ${resolve(files[i + 1])}`)
    given.push([files[i], file])
  }
  save(videoId, 'key', { site: new URL(site).origin, key })
  for (const [id, file] of given) save(videoId, join('files', id), file)
  const running = async () => {
    const port = read(videoId, 'server')?.port
    return port && (await servedOn(port)) === videoId ? port : null
  }
  let port = await running()
  if (!port) {
    spawn(process.execPath, [fileURLToPath(import.meta.url), '--serve', videoId], { detached: true, stdio: 'ignore', cwd: homedir() }).unref()
    for (let i = 0; i < 50 && !port; i++) {
      await new Promise((r) => setTimeout(r, 100))
      port = await running()
    }
  }
  if (!port) throw new Error('The review page did not start.')
  console.log(`http://localhost:${port}/review/videos/${videoId}`)
}

if (process.argv[2] === '--serve') serve(process.argv[3])
else
  open(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
