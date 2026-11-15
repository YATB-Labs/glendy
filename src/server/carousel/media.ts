// Reads a downloaded video with Cloudflare's media services: audio for Whisper, and storyboard sheets of one frame per
// second (docs/design/video-to-carousel.md, "Media processing"). Every call reads the video straight from R2.
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import type { TranscriptSegment } from '#/server/db/schema'
import { ConversionFailure } from './failure'

export const WHISPER = '@cf/openai/whisper-large-v3-turbo'
/** The Media binding extracts at most 60 s of audio per call. */
export const AUDIO_CHUNK_S = 60
export const SHEET = { columns: 4, rows: 4, intervalMs: 1000, tileWidth: 180 } as const
const PER_SHEET = SHEET.columns * SHEET.rows

async function video(key: string) {
  const object = await env.MEDIA.get(key)
  // Gone from R2 (deleted meanwhile): the retry of the conversion downloads it again.
  if (!object) throw new ConversionFailure('download_failed', `missing ${key}`)
  return object.body
}

const whisper = z.object({
  text: z.string().default(''),
  transcription_info: z.object({ language: z.string().nullish(), duration: z.number().nullish() }).nullish(),
  segments: z
    .array(
      z.object({
        start: z.number(),
        end: z.number(),
        text: z.string(),
        words: z.array(z.object({ word: z.string(), start: z.number(), end: z.number() })).nullish(),
      }),
    )
    .nullish(),
})

export type TranscriptChunk = { text: string; language: string | null; durationS: number | null; segments: TranscriptSegment[] }

const ms = (s: number, offsetS: number) => Math.round((s + offsetS) * 1000)

/** Transcribes `[chunk × 60 s, +60 s)` of the video; timestamps are relative to the whole video. */
export async function transcribeChunk(key: string, chunk: number): Promise<TranscriptChunk> {
  const offset = chunk * AUDIO_CHUNK_S
  const audio = await env.VIDEO.input(await video(key))
    .output({ mode: 'audio', time: `${offset}s`, duration: `${AUDIO_CHUNK_S}s` })
    .response()
  if (!audio.ok) throw new Error(`audio extraction failed with ${audio.status}`)
  const bytes = Buffer.from(await audio.arrayBuffer())
  const result = whisper.parse(await env.AI.run(WHISPER, { audio: bytes.toString('base64') }))
  return {
    text: result.text.trim(),
    language: result.transcription_info?.language ?? null,
    durationS: result.transcription_info?.duration ?? null,
    segments: (result.segments ?? []).map((s) => ({
      startMs: ms(s.start, offset),
      endMs: ms(s.end, offset),
      text: s.text.trim(),
      words: (s.words ?? []).map((w) => ({ startMs: ms(w.start, offset), endMs: ms(w.end, offset), word: w.word.trim() })),
    })),
  }
}

/** How many frames, one per second, a video of `durationMs` has: one at 0 s and one at each whole second before its end. */
export const frameCount = (durationMs: number) => Math.max(1, Math.ceil(durationMs / SHEET.intervalMs))
export const sheetCount = (durationMs: number) => Math.ceil(frameCount(durationMs) / PER_SHEET)
export const framesInSheet = (durationMs: number, sheet: number) => Math.min(PER_SHEET, frameCount(durationMs) - sheet * PER_SHEET)

export const storyboardKey = (accountId: string, postId: string, assetId: string, sheet: number) =>
  `accounts/${accountId}/posts/${postId}/derived/${assetId}/storyboard/${sheet}.jpg`

const stream = (bytes: Uint8Array<ArrayBuffer>) => new Blob([bytes]).stream()
const BLACK_PIXEL = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const jpeg = async (image: ImageTransformer) => new Uint8Array(await (await image.output({ format: 'image/jpeg', quality: 85 })).response().arrayBuffer())

/**
 * One storyboard sheet as a JPEG grid. The Media binding's spritesheet is a single column of frames, and the Images
 * binding takes at most 10 transforms per call, so the column is laid out in two passes: each row of 4 tiles, then
 * the 4 rows. Cells past the last frame stay black.
 */
export async function storyboardSheet(key: string, sheet: number, frames: number) {
  const startS = (sheet * PER_SHEET * SHEET.intervalMs) / 1000
  const strip = await env.VIDEO.input(await video(key))
    .transform({ width: SHEET.tileWidth })
    .output({ mode: 'spritesheet', time: `${startS}s`, duration: `${frames}s`, imageCount: frames })
    .response()
  if (!strip.ok) throw new Error(`spritesheet failed with ${strip.status}`)
  const column = new Uint8Array(await strip.arrayBuffer())
  const info = await env.IMAGES.info(stream(column))
  if (!('height' in info)) throw new Error('spritesheet is not a raster image')
  const tile = { width: info.width, height: Math.round(info.height / frames) }
  // A 1×1 black pixel stretched to size. Padding a real image leaves a shrunken copy in the empty cells.
  const canvas = (height: number) => env.IMAGES.input(stream(BLACK_PIXEL)).transform({ width: tile.width * SHEET.columns, height, fit: 'cover' })

  const rows: Uint8Array<ArrayBuffer>[] = []
  for (let r = 0; r * SHEET.columns < frames; r++) {
    let row = canvas(tile.height)
    for (let c = 0; c < SHEET.columns && r * SHEET.columns + c < frames; c++) {
      const top = (r * SHEET.columns + c) * tile.height
      row = row.draw(env.IMAGES.input(stream(column)).transform({ trim: { top, left: 0, width: tile.width, height: tile.height } }), { top: 0, left: c * tile.width })
    }
    rows.push(await jpeg(row))
  }
  let grid = canvas(tile.height * SHEET.rows)
  rows.forEach((row, r) => (grid = grid.draw(env.IMAGES.input(stream(row)), { top: r * tile.height, left: 0 })))
  return { jpeg: await jpeg(grid), tileWidth: tile.width, tileHeight: tile.height }
}
