// Reads a downloaded video with ffmpeg in the media container (processor.ts, containers/media/): its length, audio
// for Whisper, and storyboard sheets of one frame per second (docs/design/video-to-carousel.md, "Media processing").
import { env } from 'cloudflare:workers'
import { z } from 'zod'
import type { TranscriptSegment } from '#/server/db/schema'
import { runFake, runModel } from './ai'
import { ProcessFailure } from './failure'
import { processorFetch } from './processor'

export const WHISPER = '@cf/openai/whisper-large-v3-turbo'
/** Audio goes to Whisper a minute at a time, which keeps each request small and each step short. */
export const AUDIO_CHUNK_S = 60
/** Each cell's long edge in pixels: a 9:16 video makes 270 × 480 cells and a 1080 × 1920 sheet. */
export const SHEET = { columns: 4, rows: 4, intervalMs: 1000, edge: 480 } as const
const PER_SHEET = SHEET.columns * SHEET.rows

/** A container answer that isn't a success. A missing source means R2 lost the video; the retry downloads it again. */
async function failed(response: Response, what: string): Promise<never> {
  const body = await response.text()
  if (response.status === 404) throw new ProcessFailure('download_failed', `the source video is missing from R2 (${what})`)
  throw new Error(`${what} failed with ${response.status}: ${body.slice(0, 300)}`)
}

// fps defaults to null: a container from before it measured fps can still answer during a deploy.
const probed = z.object({ durationMs: z.number().int().positive(), hasAudio: z.boolean(), fps: z.number().positive().nullable().default(null) })

/** The video's exact length, whether it has sound and its frame rate (null when ffprobe can't tell), from ffprobe. */
export async function probe(key: string) {
  const response = await processorFetch(key, '/probe', {})
  if (!response.ok) await failed(response, 'probe')
  return probed.parse(await response.json())
}

const whisper = z.object({
  text: z.string().default(''),
  transcription_info: z.object({ language: z.string().nullish() }).nullish(),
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

export type TranscriptChunk = { text: string; language: string | null; segments: TranscriptSegment[] }

const ms = (s: number, offsetS: number) => Math.round((s + offsetS) * 1000)

/** Transcribes `[chunk × 60 s, +60 s)` of the video; timestamps are relative to the whole video. */
export async function transcribeChunk(key: string, chunk: number): Promise<TranscriptChunk> {
  const offset = chunk * AUDIO_CHUNK_S
  const audio = await processorFetch(key, '/audio', { startS: offset, durationS: AUDIO_CHUNK_S })
  if (!audio.ok) await failed(audio, `audio chunk ${chunk}`)
  const bytes = Buffer.from(await audio.arrayBuffer())
  const input = { audio: bytes.toString('base64') }
  // The var is typed as its production value, "". verify:flow points it at scripts/fake-ai.ts, so no run pays for Whisper.
  const fake: string = env.AI_GATEWAY_BASE_URL
  const result = whisper.parse(fake ? await runFake(fake, WHISPER, input) : (await runModel(WHISPER, input)).answer)
  return {
    text: result.text.trim(),
    language: result.transcription_info?.language ?? null,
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

export const storyboardKey = (postId: string, assetId: string, sheet: number) => `posts/${postId}/derived/${assetId}/storyboard/${sheet}.jpg`

/** One storyboard sheet as a JPEG: ffmpeg tiles `frames` frames 4×4 with each one's time burned in; empty cells are black. */
export async function storyboardSheet(key: string, sheet: number, frames: number) {
  const response = await processorFetch(key, '/storyboard', { startS: (sheet * PER_SHEET * SHEET.intervalMs) / 1000, frames, edge: SHEET.edge })
  if (!response.ok) await failed(response, `storyboard sheet ${sheet}`)
  return {
    jpeg: new Uint8Array(await response.arrayBuffer()),
    tileWidth: Number(response.headers.get('x-tile-width')),
    tileHeight: Number(response.headers.get('x-tile-height')),
  }
}

/**
 * The start of the frame that is on screen at `timeMs`, in whole milliseconds, never earlier than that frame's start:
 * a rounded-down millisecond could fall in the frame before. Without a frame rate the time stays as it is.
 */
export function snapToFrame(timeMs: number, fps: number | null) {
  if (!fps) return timeMs
  return Math.ceil((Math.floor((timeMs * fps) / 1000 + 1e-9) * 1000) / fps - 1e-9)
}

const cutResult = z.object({
  frames: z.array(z.object({ timeMs: z.number(), width: z.number().int().positive(), height: z.number().int().positive(), jpeg: z.string() })),
})

/** Full-size JPEG frames at exact times (`timesMs` as given, snap them first), in one call to the container, in order. */
export async function cutFrames(sourceKey: string, timesMs: number[]) {
  const response = await processorFetch(sourceKey, '/frames', { timesMs })
  if (!response.ok) await failed(response, 'frame cut')
  const { frames } = cutResult.parse(await response.json())
  if (frames.length !== timesMs.length) throw new Error(`frame cut returned ${frames.length} frames for ${timesMs.length} times`)
  return frames.map(({ jpeg, ...frame }) => ({ ...frame, jpeg: new Uint8Array(Buffer.from(jpeg, 'base64')) }))
}
