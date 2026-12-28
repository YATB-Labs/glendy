// public/video-review.mjs, run as an agent runs it, before a stand-in for the site.
import { execFile } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'

const home = mkdtempSync(join(tmpdir(), 'glendy-review-'))
const reviews = join(home, '.glendy', 'reviews')
const cut = join(home, "it's a cut.mp4")
writeFileSync(cut, 'abcdefghij')
const keyFor = (seconds: number) => `u1.vid.${Math.floor(Date.now() / 1000) + seconds}.sig`
const asked: { method?: string; url?: string; headers: http.IncomingHttpHeaders }[] = []
const site = http.createServer((req, res) => {
  asked.push({ method: req.method, url: req.url, headers: req.headers })
  res.writeHead(200, { 'set-cookie': 'a=1' }).end('from the site')
})
let origin = ''
let page = ''

/** The URL it prints, or its error. */
const open = (videoId: string, key: string, ...files: string[]) =>
  new Promise<string>((done) => execFile(process.execPath, ['public/video-review.mjs', origin, videoId, key, ...files], { env: { ...process.env, HOME: home } }, (_error, out, err) => done((out || err).trim())))

/** fetch sets neither Host nor Sec-Fetch headers. */
const ask = (path: string, headers: http.OutgoingHttpHeaders = {}, method = 'GET') =>
  new Promise<{ status?: number; headers: http.IncomingHttpHeaders; body: string }>((done, fail) => {
    const { port, host } = new URL(page)
    http
      .request({ host: '127.0.0.1', port, path, method, headers: { host, ...headers } }, (res) => {
        let body = ''
        res.on('data', (chunk) => (body += chunk)).on('end', () => done({ status: res.statusCode, headers: res.headers, body }))
      })
      .on('error', fail)
      .end()
  })
beforeAll(async () => {
  await new Promise<void>((ready) => site.listen(0, '127.0.0.1', ready))
  origin = `http://localhost:${(site.address() as AddressInfo).port}`
  page = await open('vid', keyFor(3600), 'd1', cut)
})
afterAll(() => {
  // The servers it left running.
  for (const id of readdirSync(reviews)) process.kill((JSON.parse(readFileSync(join(reviews, id, 'server'), 'utf8')) as { pid: number }).pid)
  site.close()
  rmSync(home, { recursive: true })
})

it('prints the page, keeps its URL when run again, and gives another video its own', async () => {
  expect(page).toMatch(/^http:\/\/localhost:\d+\/review\/videos\/vid$/)
  expect(await open('vid', keyFor(3600), 'd2', cut)).toBe(page)
  const other = await open('other', keyFor(3600))
  expect(new URL(other).port).not.toBe(new URL(page).port)
  expect(await open('vid', keyFor(3600), 'd3', join(home, 'none.mp4'))).toContain('No file at')
})

it('passes its page on with the key and the files it has, and no cookies either way', async () => {
  const { status, headers, body } = await ask('/review/videos/vid?v=2', { 'sec-fetch-dest': 'document', cookie: 'session=1', 'x-glendy-review-key': 'mine' })
  expect([status, body, headers['set-cookie']]).toEqual([200, 'from the site', undefined])
  const last = asked.at(-1)!
  expect(last.url).toBe('/review/videos/vid?v=2')
  expect(last.headers).toMatchObject({ host: new URL(origin).host, 'x-glendy-on-disk': 'd1,d2' })
  expect(last.headers['x-glendy-review-key']).toMatch(/^u1\.vid\./)
  expect(last.headers.cookie).toBeUndefined()
})

it('plays a file from disk, whole or in part, and the others from the site', async () => {
  const file = '/api/video-files/draft/d1'
  expect(await ask(file)).toMatchObject({ status: 200, body: 'abcdefghij', headers: { 'content-type': 'video/mp4', 'accept-ranges': 'bytes' } })
  expect(await ask(file, { range: 'bytes=2-4' })).toMatchObject({ status: 206, body: 'cde', headers: { 'content-range': 'bytes 2-4/10' } })
  expect(await ask(file, { range: 'bytes=7-' })).toMatchObject({ status: 206, body: 'hij' })
  expect(await ask(file, { range: 'bytes=-2' })).toMatchObject({ status: 206, body: 'ij' })
  expect((await ask(file, { range: 'bytes=10-' })).status).toBe(416)
  expect((await ask(`${file}?download=1`)).headers['content-disposition']).toContain("filename*=UTF-8''it")
  expect((await ask('/api/video-files/draft/d9')).body).toBe('from the site')
})

it('leads every other address to the page, and lets nothing else use the key', async () => {
  const { host } = new URL(page)
  const before = asked.length
  for (const path of ['/', '/calendar', '/videos', '/review/videos/other', '/api/auth/session']) {
    expect(await ask(path, { 'sec-fetch-dest': 'document' }), path).toMatchObject({ status: 302, headers: { location: '/review/videos/vid' } })
  }
  const refused = await Promise.all([
    ask('/api/auth/session'),
    ask('/api/video-files/draft/d1/parts/1', {}, 'PUT'),
    ask('/review/videos/vid', {}, 'POST'),
    ask('/_serverFn/x', { 'sec-fetch-site': 'cross-site' }, 'POST'),
    ask('/_serverFn/x', { 'sec-fetch-site': 'same-site' }),
    ask('/_serverFn/x', { origin: 'http://localhost:1' }, 'POST'),
    ask('/_serverFn/x', { host: `evil.example:${host.split(':')[1]}` }),
  ])
  expect(refused.map((r) => r.status)).toEqual([404, 404, 404, 403, 403, 403, 421])
  expect(asked.length).toBe(before)
  expect((await ask('/_serverFn/x', { origin: `http://${host}`, 'sec-fetch-site': 'same-origin' }, 'POST')).status).toBe(200)
  expect(asked.at(-1)!.headers.origin).toBe(origin)
})

it('gives Safari the file, which asks for a download as if it opened a page', async () => {
  const safari = { 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-origin' }
  expect(await ask('/api/video-files/draft/d1?download=1', safari)).toMatchObject({ status: 200, body: 'abcdefghij' })
  expect((await ask('/api/video-files/draft/d9?download=1', safari)).body).toBe('from the site')
})

it('keeps every file of commands run at once, on one server', async () => {
  const urls = await Promise.all([1, 2, 3, 4].map((n) => open('busy', keyFor(3600), `b${n}`, cut)))
  expect(new Set(urls).size).toBe(1)
  expect(readdirSync(join(reviews, 'busy', 'files')).sort()).toEqual(['b1', 'b2', 'b3', 'b4'])
})

it('stops playing a file that another cut was written over, until it is given again', async () => {
  const path = join(home, 'out.mp4')
  writeFileSync(path, 'v4')
  await open('vid', keyFor(3600), 'd4', path)
  expect((await ask('/api/video-files/draft/d4')).body).toBe('v4')
  writeFileSync(path, 'v5 is longer')
  await open('vid', keyFor(3600), 'd5', path)
  expect((await ask('/api/video-files/draft/d5')).body).toBe('v5 is longer')
  expect((await ask('/api/video-files/draft/d4')).body).toBe('from the site')
})

it('survives requests that it can’t pass on', async () => {
  const { port, host } = new URL(page)
  for (const [line, status] of [['GET * HTTP/1.1', 400], ['GET http://localhost/x HTTP/1.1', 400], ['GET /x HTTP/1.1\r\nTrailer: a', 200]] as const) {
    const answer = await new Promise<string>((done) => {
      const socket = connect(Number(port), '127.0.0.1', () => socket.write(`${line}\r\nHost: ${host}\r\nConnection: close\r\n\r\n`))
      let text = ''
      socket.on('data', (chunk) => (text += String(chunk))).on('close', () => done(text))
    })
    expect(answer, line).toContain(`HTTP/1.1 ${status}`)
  }
  expect((await ask('/api/video-files/draft/d1')).status).toBe(200)
})

it('keeps the key where only this user reads it, and answers nothing once it ends', async () => {
  const file = join(reviews, 'vid', 'key')
  expect(statSync(file).mode & 0o777).toBe(0o600)
  writeFileSync(file, JSON.stringify({ site: origin, key: keyFor(-1) }))
  expect(await ask('/api/video-files/draft/d1')).toMatchObject({ status: 410 })
})
