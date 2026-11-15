// The whole video's transcript as one SubRip file, built from segments already on the video's timeline.
import type { TranscriptSegment } from '#/server/db/schema'

/** Longer Whisper segments are split at word boundaries, so each caption stays readable. */
const MAX_CUE_MS = 7000

type Cue = { startMs: number; endMs: number; text: string }

function cues(segment: TranscriptSegment): Cue[] {
  if (segment.endMs - segment.startMs <= MAX_CUE_MS || segment.words.length < 2) return [segment]
  const out: Cue[] = []
  for (const word of segment.words) {
    const last = out.at(-1)
    if (last && word.endMs - last.startMs <= MAX_CUE_MS) {
      last.endMs = word.endMs
      last.text += ` ${word.word}`
    } else out.push({ startMs: word.startMs, endMs: word.endMs, text: word.word })
  }
  return out
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')
const time = (ms: number) =>
  `${pad(Math.floor(ms / 3_600_000))}:${pad(Math.floor(ms / 60_000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`

/** Cues numbered 1…n across the whole video, or an empty string when nothing was said. */
export function toSrt(segments: TranscriptSegment[]) {
  return segments
    .flatMap(cues)
    .filter((c) => c.text.trim())
    .map((c, i) => `${i + 1}\n${time(c.startMs)} --> ${time(c.endMs)}\n${c.text.trim()}\n`)
    .join('\n')
}
