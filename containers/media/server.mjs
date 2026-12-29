// ffmpeg over HTTP for video to carousel (docs/design/video-to-carousel.md). The Worker sends JSON naming a source
// video's R2 key; the server reads the video through http://r2.internal/<key> (served by the Worker, read-only) once
// per container instance, runs ffmpeg, and answers with the result's bytes. No dependencies beyond Node and ffmpeg.
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { readFile, rename, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const COLUMNS = 4
const ROWS = 4
const FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

class Failure extends Error {
  constructor(status, code, detail) {
    super(detail)
    this.status = status
    this.code = code
  }
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-4000)))
    child.on('error', reject)
    // No code means a signal ended it, such as when memory ran out, which says nothing about the video.
    child.on('close', (code) => (code === 0 ? resolve(stdout) : reject(new Failure(500, code === null ? 'ffmpeg_killed' : 'ffmpeg_failed', stderr.trim().split('\n').slice(-3).join(' | ')))))
  })
}

const downloads = new Map()

/** The source video on local disk, downloaded once per instance, however many requests ask at the same time. Keys are R2 keys of downloaded post videos, of videos uploaded to publish, of a video project's files, or of uploads in the library. */
async function source(key) {
  if (typeof key !== 'string' || !/\/(source|media|videos|library)\//.test(key)) throw new Failure(400, 'bad_source', 'source must be a source video key')
  const path = `/tmp/${encodeURIComponent(key)}`
  if (existsSync(path)) return path
  if (!downloads.has(key)) downloads.set(key, download(key, path).finally(() => downloads.delete(key)))
  return downloads.get(key)
}

async function download(key, path) {
  const response = await fetch(`http://r2.internal/${key}`)
  if (!response.ok || !response.body) throw new Failure(response.status === 404 ? 404 : 502, 'source_unavailable', `R2 answered ${response.status}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(`${path}.part`))
  await rename(`${path}.part`, path)
  return path
}

async function probe({ source: key }) {
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height,avg_frame_rate', '-of', 'json', await source(key)])
  const info = JSON.parse(out)
  const video = info.streams?.find((s) => s.codec_type === 'video')
  return {
    durationMs: Math.round(Number(info.format?.duration ?? 0) * 1000),
    width: video?.width ?? null,
    height: video?.height ?? null,
    hasAudio: Boolean(info.streams?.some((s) => s.codec_type === 'audio')),
    fps: fps(video?.avg_frame_rate),
  }
}

/** ffprobe writes a frame rate as a fraction such as 30000/1001; "0/0" means unknown. */
function fps(rate) {
  const [n, d] = String(rate ?? '').split('/').map(Number)
  return n > 0 && d > 0 ? n / d : null
}

/** `durationS` seconds of mono 16 kHz audio from `startS`, as M4A, for Whisper. */
async function audio({ source: key, startS, durationS }) {
  const input = await source(key)
  const out = `/tmp/audio-${process.hrtime.bigint()}.m4a`
  try {
    await run('ffmpeg', ['-v', 'error', '-ss', String(startS), '-t', String(durationS), '-i', input, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'aac', '-b:a', '48k', '-y', out])
    return await readFile(out)
  } finally {
    await rm(out, { force: true })
  }
}

/**
 * One storyboard sheet: `frames` frames, one per second from `startS`, tiled 4×4 row by row with each frame's time
 * burned in. ffmpeg's tile filter leaves cells past the last frame black.
 */
async function storyboard({ source: key, startS, frames, edge }) {
  const input = await source(key)
  const out = `/tmp/sheet-${process.hrtime.bigint()}.jpg`
  const scale = `scale='if(gt(iw,ih),${edge},-2)':'if(gt(iw,ih),-2,${edge})'`
  const label = String.raw`%{eif\:trunc((t+${startS})/60)\:d}\:%{eif\:mod(t+${startS}\,60)\:d\:2}`
  const drawtext = `drawtext=fontfile=${FONT}:text='${label}':x=6:y=6:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=5`
  try {
    await run('ffmpeg', ['-v', 'error', '-ss', String(startS), '-t', String(frames), '-i', input, '-vf', `fps=1,${scale},${drawtext},tile=${COLUMNS}x${ROWS}`, '-frames:v', '1', '-q:v', '3', '-y', out])
    const size = JSON.parse(await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', out])).streams[0]
    return { jpeg: await readFile(out), tileWidth: size.width / COLUMNS, tileHeight: size.height / ROWS }
  } finally {
    await rm(out, { force: true })
  }
}

/**
 * Full-size frames at exact times, one JPEG each. ffmpeg seeks to the time and decodes up to it, so each image is the
 * frame on screen at that time. Frames are cut four at a time.
 */
async function frames({ source: key, timesMs }) {
  if (!Array.isArray(timesMs) || !timesMs.length || !timesMs.every((t) => Number.isInteger(t) && t >= 0)) throw new Failure(400, 'bad_times', 'timesMs must be a list of non-negative integers')
  const input = await source(key)
  const cut = async (timeMs) => {
    const out = `/tmp/frame-${process.hrtime.bigint()}.jpg`
    try {
      await run('ffmpeg', ['-v', 'error', '-ss', String(timeMs / 1000), '-i', input, '-frames:v', '1', '-q:v', '2', '-y', out])
      if (!existsSync(out)) throw new Failure(422, 'no_frame', `the video has no frame at ${timeMs} ms`)
      const size = JSON.parse(await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'json', out])).streams[0]
      return { timeMs, width: size.width, height: size.height, jpeg: (await readFile(out)).toString('base64') }
    } finally {
      await rm(out, { force: true })
    }
  }
  const cutFrames = []
  for (let i = 0; i < timesMs.length; i += 4) cutFrames.push(...(await Promise.all(timesMs.slice(i, i + 4).map(cut))))
  return { frames: cutFrames }
}

const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))

createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true })
    if (req.method !== 'POST') throw new Failure(405, 'method_not_allowed', req.method)
    let text = ''
    for await (const chunk of req) text += chunk
    const body = JSON.parse(text || '{}')
    if (req.url === '/probe') return json(res, 200, await probe(body))
    if (req.url === '/audio') {
      const m4a = await audio(body)
      return res.writeHead(200, { 'content-type': 'audio/mp4' }).end(m4a)
    }
    if (req.url === '/frames') return json(res, 200, await frames(body))
    if (req.url === '/storyboard') {
      const sheet = await storyboard(body)
      return res.writeHead(200, { 'content-type': 'image/jpeg', 'x-tile-width': sheet.tileWidth, 'x-tile-height': sheet.tileHeight }).end(sheet.jpeg)
    }
    throw new Failure(404, 'not_found', req.url)
  } catch (error) {
    const failure = error instanceof Failure ? error : new Failure(500, 'internal', String(error))
    console.error(req.url, failure.code, failure.message)
    if (res.headersSent) res.destroy()
    else json(res, failure.status, { error: failure.code, detail: failure.message })
  }
}).listen(Number(process.env.PORT ?? 8080))
