// Fixture data for the editor prototype: the Phase 1 test video (scripts/fixtures/talking.mp4, 17 s, each frame
// shows its second), a transcript shaped like Whisper's segments, and the first draft that generateCarousel would
// write for it. The transcript text is made up to fit the clip.
import type { CarouselDoc, Slide, TextLayer } from './doc'
import { newId, textLayer } from './doc'

// Vite serves files under the project root in dev, so the fixture never enters a production bundle.
export const VIDEO_URL = '/scripts/fixtures/talking.mp4'
export const VIDEO_ASPECT = 9 / 16
export const DURATION_MS = 17_000

export type Segment = { startMs: number; endMs: number; text: string }

/** What the editor needs from a prepped video: the playable file, its shape, its length and what was said. */
export type Source = { videoUrl: string; videoAspect: number; durationMs: number; transcript: Segment[] }

export const TRANSCRIPT: Segment[] = [
  { startMs: 0, endMs: 3200, text: 'I spent a week in the Bay meeting founders.' },
  { startMs: 3200, endMs: 6800, text: 'Here are three things every one of them told me.' },
  { startMs: 6800, endMs: 10_400, text: 'One. Ship before you feel ready.' },
  { startMs: 10_400, endMs: 13_600, text: 'Two. Talk to your users every single week.' },
  { startMs: 13_600, endMs: 17_000, text: 'Three. The best founders are the most curious people in the room.' },
]

const text = (words: string, patch: Partial<TextLayer> = {}) => textLayer({ text: words, ...patch })
const crop = { zoom: 1, cx: 0.5, cy: 0.5 }

// generateCarousel cuts each slide's frame from the video and stores it as a photo. The ids here stand in for those.
const slide = (id: string, timeMs: number, layers: TextLayer[]): Slide => ({ id, photo: { photoId: `ph_${id.slice(3)}`, timeMs, crop }, layers })

export const DRAFT: CarouselDoc = {
  v: 1,
  title: 'A week in the Bay',
  aspect: '4:5',
  slides: [
    slide('sl_hook', 1500, [text('I spent a week with Bay Area founders', { box: { x: 0.08, y: 0.58, w: 0.84, h: 0.2 }, size: 0.078 })]),
    slide('sl_intro', 5000, [text('3 things every one of them told me', { box: { x: 0.08, y: 0.62, w: 0.84, h: 0.16 } })]),
    slide('sl_one', 8600, [
      text('1', { box: { x: 0.08, y: 0.08, w: 0.16, h: 0.1 }, size: 0.09, background: '#548cff', outline: null }),
      text('Ship before you feel ready', { box: { x: 0.08, y: 0.66, w: 0.84, h: 0.14 } }),
    ]),
    slide('sl_two', 12_000, [
      text('2', { box: { x: 0.08, y: 0.08, w: 0.16, h: 0.1 }, size: 0.09, background: '#548cff', outline: null }),
      text('Talk to your users every single week', { box: { x: 0.08, y: 0.62, w: 0.84, h: 0.16 } }),
    ]),
    slide('sl_three', 15_200, [
      text('3', { box: { x: 0.08, y: 0.08, w: 0.16, h: 0.1 }, size: 0.09, background: '#548cff', outline: null }),
      text('The best founders are the most curious people in the room', { box: { x: 0.08, y: 0.58, w: 0.84, h: 0.2 } }),
    ]),
    slide('sl_cta', 16_600, [
      text('Which one hits hardest?', { box: { x: 0.08, y: 0.4, w: 0.84, h: 0.12 } }),
      text('Save this for your next build week', { box: { x: 0.14, y: 0.56, w: 0.72, h: 0.08 }, size: 0.042, weight: 700 }),
    ]),
  ],
}


export const FIXTURE_SOURCE: Source = { videoUrl: VIDEO_URL, videoAspect: VIDEO_ASPECT, durationMs: DURATION_MS, transcript: TRANSCRIPT }

// 0.8 s into a line, or its middle when shorter, so the frame lands while the creator says it.
export const lineFrame = (line: Segment) => line.startMs + Math.min(800, (line.endMs - line.startMs) / 2)

/**
 * A stand-in for generateCarousel's model call, so the prototype can open a real conversion: one slide per transcript
 * line, spread evenly through the video, 4 to 10 slides by length. The real draft comes from Claude Sonnet 5.5, which picks the count.
 */
export function standInDraft(title: string, source: Source): CarouselDoc {
  const count = Math.min(10, Math.max(4, Math.round(source.durationMs / 20_000)))
  const lines = source.transcript
  const picks = Array.from({ length: count }, (_, i) =>
    lines.length ? lines[Math.round((i * (lines.length - 1)) / (count - 1))] : { startMs: (i * source.durationMs) / count, endMs: ((i + 1) * source.durationMs) / count, text: 'Your words here' },
  )
  const unique = picks.filter((line, i) => picks.indexOf(line) === i)
  return { v: 1, title, aspect: '4:5', slides: unique.map((line) => slide(newId('sl'), Math.round(lineFrame(line)), [textLayer({ text: line.text })])) }
}
