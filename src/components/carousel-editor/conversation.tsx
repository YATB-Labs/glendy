// Glendy's panel (docs/design/carousel-editor.md, "Conversations"): the conversation that wrote the carousel, as the
// creator's request, Glendy's short notes, its steps, and one row per slide that updates in place. Live while the
// draft is written, and kept in the editor afterwards.
import { isActive, type ConversationMessageView, type ConversationPart, type SlideActivity, type SlideStatus } from '#/lib/carousel'
import { siteConfig } from '#/lib/site'

type ConversationProps = {
  messages: ConversationMessageView[]
  /** "My video · TikTok · 0:48", under the request. */
  videoLine: string
  /** Glendy is still at it: the slides it works on, or else its newest step, show as under way. */
  working: boolean
  /** Each slide's status by position while the draft is written, from `carousel.progress`. */
  slideStatus?: SlideStatus[]
  /**
   * The slides Glendy is writing in the answer it streams now, in order, from `carousel.progress.building`, with each
   * one's idea from the outline. The conversation saves an answer only once it ends, so these show as rows until then.
   */
  building?: { index: number; idea: string }[]
}

type Tone = 'active' | 'done' | 'failed' | 'removed'
const MARKS = {
  done: ['bg-emerald-50 text-emerald-700', 'm3.5 8.5 3 3 6-7'],
  failed: ['bg-red-50 text-red-700', 'M8 4v5m0 3v.01'],
  removed: ['bg-zinc-100 text-zinc-500', 'M4.5 8h7'],
} as const

function StepIcon({ tone }: { tone: Tone }) {
  if (tone === 'active') return <span className="size-5 shrink-0 rounded-full border-2 border-brand-100 border-t-brand-600 motion-safe:animate-spin" />
  const [look, path] = MARKS[tone]
  return (
    <span className={`flex size-5 shrink-0 items-center justify-center rounded-full ${look}`}>
      <svg viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
        <path d={path} />
      </svg>
    </span>
  )
}

export function Conversation({ messages, videoLine, working, slideStatus = [], building = [] }: ConversationProps) {
  const [request, ...replies] = messages
  const saved = replies.flatMap((m) => m.parts)
  const rowed = new Set(saved.flatMap((p) => (p.type === 'slide' ? [p.slideIndex] : [])))
  const streaming: SlideActivity[] = (working ? building : [])
    .filter((b, i, all) => !rowed.has(b.index) && all.findIndex((o) => o.index === b.index) === i)
    .map((b) => ({ type: 'slide', key: `building-${b.index}`, slideIndex: b.index, idea: b.idea, trail: [isActive(slideStatus[b.index]) ? 'designing' : 'designed'] }))
  const parts = [...saved, ...streaming]
  const statusOf = (p: SlideActivity) => (working && p.slideIndex !== null ? slideStatus[p.slideIndex] : undefined)
  const slideBusy = parts.some((p) => p.type === 'slide' && isActive(statusOf(p)))
  const last = parts.reduce((at, p, i) => (p.type === 'activity' ? i : at), -1)
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-zinc-50 p-4">
        <p className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">Your request</p>
        <p className="mt-1 text-sm">{request?.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ') || 'Turn this video into a carousel.'}</p>
        <p className="mt-0.5 truncate text-xs text-zinc-500">{videoLine}</p>
      </div>
      <ol aria-label={`What ${siteConfig.name} did`} aria-live="polite" className="space-y-2.5">
        {parts.map((part, i) =>
          part.type === 'slide' ? (
            <SlideRow key={part.key} part={part} busy={isActive(statusOf(part))} failed={statusOf(part) === 'failed'} />
          ) : (
            <Part key={i} part={part} active={working && !slideBusy && i === last} />
          ),
        )}
        {working && last < 0 && (
          <li aria-current="step" className="flex gap-3 text-sm font-semibold">
            <StepIcon tone="active" />
            Watching your video and reading your style
          </li>
        )}
      </ol>
    </div>
  )
}

function Part({ part, active }: { part: Exclude<ConversationPart, SlideActivity>; active: boolean }) {
  if (part.type === 'text') return <li className="rounded-2xl rounded-tl-md bg-brand-50 px-3 py-2 text-sm text-zinc-800">{part.text}</li>
  return (
    <li aria-current={active ? 'step' : undefined} className={`flex gap-3 text-sm ${active ? 'font-semibold' : 'text-zinc-700'}`}>
      <StepIcon tone={active ? 'active' : 'done'} />
      <span className="min-w-0 pt-px">{part.label}</span>
    </li>
  )
}

/** A slide's row: which slide, and what happened to it. */
function SlideRow({ part, busy, failed }: { part: SlideActivity; busy: boolean; failed: boolean }) {
  const tone: Tone = busy ? 'active' : part.slideIndex === null ? 'removed' : failed ? 'failed' : 'done'
  return (
    <li aria-current={busy ? 'step' : undefined} className={`flex gap-3 text-sm ${tone === 'removed' ? 'text-zinc-500' : 'text-zinc-700'}`}>
      <StepIcon tone={tone} />
      <span className="min-w-0 flex-1 pt-px">
        <span className="line-clamp-2">
          <span className="font-semibold">{part.slideIndex === null ? 'Removed slide' : `Slide ${part.slideIndex + 1}`}</span>
          {part.idea && ` · ${part.idea}`}
        </span>
        <span className={`block text-xs ${failed ? 'text-red-700' : 'text-zinc-500'}`}>{part.trail.join(' · ')}</span>
      </span>
    </li>
  )
}
