// The browser's side of an upload: photos redrawn as JPEG, a video's length, size and poster frame read, and the bytes
// sent to glendy in parts. Nothing reaches a platform until the creator posts.
import { MEDIA_TYPES, type MediaContentType } from '#/lib/publish'
import type { MediaFacts } from '#/lib/publish-rules'
import { completeMediaUpload, startMediaUpload } from '#/server/publish/functions'
import { SHAPE_SIZE, type Shape } from './composer-state'

/** One decode at a time, so a phone holds one full-size photo in memory, not twenty. */
let decoding: Promise<unknown> = Promise.resolve()
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const next = decoding.then(work, work)
  decoding = next.catch(() => {})
  return next
}

/** Draws `source` onto a white canvas of `width` × `height` and returns it as a JPEG. `crop` is the part of the source. */
async function drawJpeg(source: Blob, size: (w: number, h: number) => { width: number; height: number; crop: [number, number, number, number] }) {
  return oneAtATime(async () => {
    const bitmap = await createImageBitmap(source)
    const { width, height, crop } = size(bitmap.width, bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    context.drawImage(bitmap, ...crop, 0, 0, width, height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
    canvas.width = 0
    if (!blob) throw new Error('Could not convert the image')
    return { blob, width, height }
  })
}

/** Instagram takes JPEG, and TikTok photos up to 1080 px on the short side, so every photo is redrawn at most 1080 wide. */
export const toJpeg = (file: Blob) =>
  drawJpeg(file, (w, h) => {
    const scale = Math.min(1, 1080 / w)
    return { width: Math.round(w * scale), height: Math.round(h * scale), crop: [0, 0, w, h] }
  })

/** The middle of a photo at the carousel's shape, at the size Instagram shows it. */
export const cropTo = (photo: Blob, shape: Shape) =>
  drawJpeg(photo, (w, h) => {
    const [width, height] = SHAPE_SIZE[shape]
    const scale = Math.max(width / w, height / h)
    const [cw, ch] = [width / scale, height / scale]
    return { width, height, crop: [(w - cw) / 2, (h - ch) / 2, cw, ch] }
  })

/** A video's length and size, and a small JPEG of its first moments for thumbnails (null if the browser can't draw it). */
export function readVideo(file: Blob): Promise<{ durationMs: number; width: number; height: number; poster: Blob | null }> {
  const url = URL.createObjectURL(file)
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const done = () => {
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
  return new Promise<{ durationMs: number; width: number; height: number; poster: Blob | null }>((resolve, reject) => {
    video.onerror = () => reject(new Error('Could not read the video'))
    video.onloadedmetadata = () => {
      const meta = { durationMs: Math.round(video.duration * 1000), width: video.videoWidth, height: video.videoHeight }
      const timer = setTimeout(() => resolve({ ...meta, poster: null }), 4000)
      video.onseeked = () => {
        const scale = Math.min(1, 480 / video.videoWidth)
        const canvas = document.createElement('canvas')
        canvas.width = Math.round(video.videoWidth * scale)
        canvas.height = Math.round(video.videoHeight * scale)
        canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
        canvas.toBlob(
          (poster) => {
            clearTimeout(timer)
            resolve({ ...meta, poster })
          },
          'image/jpeg',
          0.8,
        )
      }
      video.currentTime = Math.min(0.1, video.duration / 2)
    }
    video.src = url
  }).finally(done)
}

/** A muted, hidden video of `src` with its metadata loaded; rejects when the browser can't play it, or after 30 seconds without an answer. Call `close` after. */
export function openVideo(src: string) {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const close = () => {
    video.removeAttribute('src')
    video.load()
  }
  return new Promise<{ video: HTMLVideoElement; close: () => void }>((resolve, reject) => {
    // Closed, or it holds one of the few connections a browser opens to a site.
    const fail = (reason: string) => {
      clearTimeout(timer)
      close()
      reject(new Error(reason))
    }
    const timer = setTimeout(() => fail('The video did not load'), 30_000)
    video.onerror = () => fail('Could not read the video')
    video.onloadedmetadata = () => {
      if (!video.videoWidth) return fail('No picture')
      clearTimeout(timer)
      resolve({ video, close })
    }
    video.src = src
  })
}

/** Moves `video` to `ms`, just short of the end, and waits for the frame; rejects after 5 seconds without one. */
export function seekTo(video: HTMLVideoElement, ms: number) {
  const time = Math.max(0, Math.min(ms / 1000, video.duration - 0.05))
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Seek timed out')), 5000)
    const done = () => (clearTimeout(timer), resolve())
    video.onerror = () => (clearTimeout(timer), reject(new Error('Could not seek')))
    // WebKit fires no `seeked` for the time the video is already at.
    if (video.currentTime === time && !video.seeking) {
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) done()
      else video.onloadeddata = done
      return
    }
    video.onseeked = done
    video.currentTime = time
  })
}

/** The frame at `ms` as a JPEG at most 1080 wide: Facebook takes a cover only as an image. */
export async function frameJpeg(src: string, ms: number) {
  const { video, close } = await openVideo(src)
  try {
    await seekTo(video, ms)
    const scale = Math.min(1, 1080 / video.videoWidth)
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) })
    canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9))
    if (!blob) throw new Error('Could not draw the frame')
    return { blob, width: canvas.width, height: canvas.height }
  } finally {
    close()
  }
}

function putPart(url: string, body: Blob, signal: AbortSignal, onProgress: (loaded: number) => void) {
  return new Promise<{ partNumber: number; etag: string }>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => {
      let result: { ok?: boolean; part?: { partNumber: number; etag: string }; error?: string } = {}
      try {
        result = JSON.parse(xhr.responseText || '{}')
      } catch {
        // The edge answers some errors (a 403, a 502) with text or HTML: the status says what happened.
      }
      if (xhr.status === 200 && result.ok && result.part) resolve(result.part)
      else reject(new Error(result.error ?? `HTTP ${xhr.status}`))
    }
    xhr.onerror = () => reject(new Error('network'))
    xhr.ontimeout = () => reject(new Error('timeout'))
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(body)
  })
}

/** Runs `work`, and twice more a moment later when it fails, so a dropped connection doesn't end a long upload. */
export async function persist<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (const wait of [1000, 3000]) {
    try {
      return await work()
    } catch (error) {
      if (signal?.aborted) throw error
      await new Promise((r) => setTimeout(r, wait))
      signal?.throwIfAborted()
    }
  }
  return work()
}

/** Sends an opened upload's parts in order, each to `<path>/parts/<number>`, and returns their receipts. */
export async function sendParts(path: string, blob: Blob, opened: { partBytes: number; partCount: number }, signal: AbortSignal, onProgress: (progress: number) => void) {
  const parts = []
  for (let n = 1; n <= opened.partCount; n++) {
    signal.throwIfAborted()
    const offset = (n - 1) * opened.partBytes
    const end = n === opened.partCount ? blob.size : offset + opened.partBytes
    parts.push(await persist(() => putPart(`${path}/parts/${n}`, blob.slice(offset, end), signal, (loaded) => onProgress((offset + loaded) / blob.size)), signal))
  }
  return parts
}

/** Sends a file to glendy in parts and returns its media id. */
export async function uploadBlob(
  brandId: string,
  blob: Blob,
  meta: { fileName: string; contentType: MediaContentType } & Pick<MediaFacts, 'durationMs' | 'width' | 'height'>,
  signal: AbortSignal,
  onProgress: (progress: number) => void,
) {
  const opened = await startMediaUpload({ data: { brandId, sizeBytes: blob.size, ...meta } })
  if (!opened.ok) throw new Error(opened.error)
  const parts = await sendParts(`/api/media/${opened.mediaId}`, blob, opened, signal, onProgress)
  const done = await completeMediaUpload({ data: { mediaId: opened.mediaId, parts } })
  if (!done.ok) throw new Error(done.error)
  return opened.mediaId
}

export const isVideo = (file: Blob) => (MEDIA_TYPES.video.contentTypes as readonly string[]).includes(file.type)
export const isPhoto = (file: Blob) => file.type.startsWith('image/')
export const jpegName = (name: string, suffix = '') => `${name.replace(/\.\w+$/, '')}${suffix}.jpg`
