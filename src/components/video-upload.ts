// The browser's side of a video project's uploads: what the file says about itself, then its bytes in parts.
import { useSyncExternalStore } from 'react'
import { persist, readVideo, sendParts } from '#/components/composer/upload'
import { videoFilePath, videoPosterPath } from '#/lib/videos'
import { completeAssetUploadFn, completeDraftUploadFn, deleteAssetFn, startAssetUploadFn, startDraftUploadFn } from '#/server/videos/functions'

type Facts = { durationMs: number | null; width: number | null; height: number | null; poster: Blob | null }
const UNKNOWN: Facts = { durationMs: null, width: null, height: null, poster: null }
/** A live recording has an infinite length, and a video track can have no picture. */
const known = (n: number) => (Number.isFinite(n) && n > 0 ? Math.round(n) : null)

function readAudio(file: File) {
  const url = URL.createObjectURL(file)
  const audio = new Audio()
  return new Promise<Facts>((resolve, reject) => {
    audio.onloadedmetadata = () => resolve({ ...UNKNOWN, durationMs: known(audio.duration * 1000) })
    audio.onerror = () => reject(new Error('Could not read the audio'))
    audio.src = url
  }).finally(() => URL.revokeObjectURL(url))
}

async function readImage(file: File): Promise<Facts> {
  const bitmap = await createImageBitmap(file)
  const { width, height } = bitmap
  bitmap.close()
  return { ...UNKNOWN, width, height }
}

/** A file's length and size, as far as this browser can read it: a camera's raw format uploads without them. */
async function factsOf(file: File): Promise<Facts> {
  try {
    if (file.type.startsWith('video/')) {
      const { durationMs, width, height, poster } = await readVideo(file)
      return { durationMs: known(durationMs), width: known(width), height: known(height), poster }
    }
    if (file.type.startsWith('audio/')) return await readAudio(file)
    if (file.type.startsWith('image/')) return await readImage(file)
  } catch {
    // Not a format it reads.
  }
  return UNKNOWN
}

const never = new AbortController().signal

type DraftUpload = { file: File; note: string; progress: number; failed: boolean }
export type VideoUploads = {
  /** The draft on its way up, or the one that failed, kept to try again. */
  draft: DraftUpload | null
  /** Files being uploaded, by asset id: how far each is, from 0 to 1. */
  assets: Readonly<Record<string, number>>
  /** While files are being opened or sent. */
  sending: boolean
  problems: readonly { name: string; reason: 'empty' | 'failed' }[]
}

// Uploads outlive the page that started them, so another page of the app doesn't stop one, and coming back shows it.
// Only the browser writes here, by video id.
const NONE: VideoUploads = { draft: null, assets: {}, sending: false, problems: [] }
const uploads = new Map<string, VideoUploads>()
const listeners = new Set<() => void>()

function change(videoId: string, next: (now: VideoUploads) => Partial<VideoUploads>) {
  const now = uploads.get(videoId) ?? NONE
  uploads.set(videoId, { ...now, ...next(now) })
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export const useVideoUploads = (videoId: string) => useSyncExternalStore(subscribe, () => uploads.get(videoId) ?? NONE, () => NONE)

/** Asks before the tab closes, until `work` ends. */
async function keepTabOpen(work: () => Promise<void>) {
  const warn = (e: BeforeUnloadEvent) => e.preventDefault()
  window.addEventListener('beforeunload', warn)
  try {
    await work()
  } finally {
    window.removeEventListener('beforeunload', warn)
  }
}

/** Throws an operation's refusal, so `persist` tries it again: a flag check that timed out refuses too. */
async function accepted<T extends { ok: boolean }>(call: Promise<T>) {
  const result = await call
  if (!result.ok) throw new Error('Refused')
  return result as Extract<T, { ok: true }>
}

/**
 * Uploads files of any type to the project. Every file is opened first, so the list shows them all while they go up one
 * at a time. `refresh` reloads the page's data.
 */
export const uploadAssets = (videoId: string, files: readonly File[], refresh: () => Promise<void>) =>
  keepTabOpen(async () => {
    const failed = (name: string) => change(videoId, ({ problems }) => ({ problems: [...problems, { name, reason: 'failed' }] }))
    change(videoId, () => ({ sending: true, problems: files.filter((f) => f.size === 0).map(({ name }) => ({ name, reason: 'empty' })) }))
    const opened = []
    for (const file of files.filter((f) => f.size > 0)) {
      try {
        const { poster: _, ...facts } = await factsOf(file)
        const upload = await accepted(startAssetUploadFn({ data: { videoId, fileName: file.name, sizeBytes: file.size, ...(file.type && { contentType: file.type }), ...facts } }))
        opened.push({ file, upload })
        change(videoId, ({ assets }) => ({ assets: { ...assets, [upload.fileId]: 0 } }))
      } catch {
        failed(file.name)
      }
    }
    if (opened.length) await refresh()
    for (const { file, upload } of opened) {
      const { fileId } = upload
      let settled = true
      try {
        const parts = await sendParts(videoFilePath({ type: 'asset', fileId }), file, upload, never, (progress) => change(videoId, ({ assets }) => ({ assets: { ...assets, [fileId]: progress } })))
        await persist(() => accepted(completeAssetUploadFn({ data: { fileId, parts } })))
      } catch {
        failed(file.name)
        settled = await deleteAssetFn({ data: { assetId: fileId } }).then(() => true, () => false)
      }
      // Offline, a reload of the page's data would replace the page, and what it says went wrong, with an error screen.
      if (settled) await refresh()
      change(videoId, ({ assets: { [fileId]: _, ...assets } }) => ({ assets }))
    }
    change(videoId, () => ({ sending: false }))
  })

// A draft whose bytes all arrived, by file: trying again finishes that one, where a second upload would make a second version.
const arrived = new WeakMap<File, { fileId: string; parts: { partNumber: number; etag: string }[] }>()

/** Uploads a finished cut as the video's next version. After a failure, call it again with the same file. */
export const uploadDraft = (videoId: string, file: File, note: string, refresh: () => Promise<void>) =>
  keepTabOpen(async () => {
    const show = (progress: number, failed = false) => change(videoId, () => ({ draft: { file, note, progress, failed } }))
    show(0)
    try {
      let receipt = arrived.get(file)
      if (!receipt) {
        const { poster, ...facts } = await factsOf(file)
        const { fileId, ...opened } = await accepted(startDraftUploadFn({ data: { videoId, fileName: file.name, contentType: file.type, sizeBytes: file.size, changeNote: note, ...facts } }))
        const parts = await sendParts(videoFilePath({ type: 'draft', fileId }), file, opened, never, show)
        // The player shows the first frame without one.
        if (poster) await fetch(videoPosterPath(fileId), { method: 'PUT', body: poster }).catch(() => {})
        receipt = { fileId, parts }
        arrived.set(file, receipt)
      }
      const { fileId, parts } = receipt
      await persist(() => accepted(completeDraftUploadFn({ data: { fileId, parts } })))
    } catch {
      return show(0, true)
    }
    // The same file can be another version later.
    arrived.delete(file)
    await refresh()
    change(videoId, () => ({ draft: null }))
  })
