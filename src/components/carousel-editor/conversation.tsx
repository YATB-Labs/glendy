// Glendy's panel (docs/design/carousel-editor.md, "Conversations"): the conversation that wrote the carousel, as the
// creator's request, Glendy's short notes, its steps, and one row per slide that updates in place. A slide designers
// worked on opens to their steps. Live while the draft is written, and kept in the editor afterwards.
import { useEffect, useId, useState } from 'react'
import { isActive, type ConversationMessageView, type ConversationPart, type SlideActivity, type SlideStatus } from '#/lib/carousel'
import { siteConfig } from '#/lib/site'
import { fetchCarouselConversation } from '#/server/carousel/functions'

export type ConversationProps = {
  messages: ConversationMessageView[]
  /** "My video · TikTok · 0:48", under the request. */
  videoLine: string
  /** Glendy is still at it: the slides it works on, or else its newest step, show as under way. */
  working: boolean
  /** Each slide's status by position while the draft is written, from `carousel.progress`. */
  slideStatus?: SlideStatus[]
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

export function Conversation({ messages, videoLine, working, slideStatus = [] }: ConversationProps) {
  const [request, ...replies] = messages
  const parts = replies.flatMap((m) => m.parts)
  const statusOf = (p: SlideActivity) => (working && p.slideIndex !== null ? slideStatus[p.slideIndex] : undefined)
  // A handed-out slide stays queued until its designer first writes it.
  const busy = (p: SlideActivity) => isActive(statusOf(p)) || (statusOf(p) === 'queued' && p.threads.length > 0)
  const slideBusy = parts.some((p) => p.type === 'slide' && busy(p))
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
            <SlideRow key={part.key} part={part} busy={busy(part)} failed={part.failed || statusOf(part) === 'failed'} />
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

/** A slide's row: which slide, what happened to it, and, when designers worked on it, their steps a click away. */
function SlideRow({ part, busy, failed }: { part: SlideActivity; busy: boolean; failed: boolean }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const tone: Tone = busy ? 'active' : part.slideIndex === null ? 'removed' : failed ? 'failed' : 'done'
  const body = (
    <>
      <StepIcon tone={tone} />
      <span className="min-w-0 flex-1 pt-px">
        <span className="line-clamp-2">
          <span className="font-semibold">{part.slideIndex === null ? 'Removed slide' : `Slide ${part.slideIndex + 1}`}</span>
          {part.idea && ` · ${part.idea}`}
        </span>
        <span className={`block text-xs ${failed ? 'text-red-700' : 'text-zinc-500'}`}>{part.trail.join(' · ') || 'with a designer'}</span>
      </span>
    </>
  )
  const row = `text-sm ${tone === 'removed' ? 'text-zinc-500' : 'text-zinc-700'}`
  if (!part.threads.length)
    return (
      <li aria-current={busy ? 'step' : undefined} className={`flex gap-3 ${row}`}>
        {body}
      </li>
    )
  return (
    <li aria-current={busy ? 'step' : undefined} className={row}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className="-m-1.5 flex w-[calc(100%+0.75rem)] gap-3 rounded-xl p-1.5 text-left hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500"
      >
        {body}
        <span className="sr-only">, {open ? 'hide' : 'see'} its steps</span>
        <svg aria-hidden viewBox="0 0 16 16" className={`mt-0.5 size-4 shrink-0 fill-none stroke-zinc-400 stroke-2 motion-safe:transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div id={id} className="mt-2 ml-2.5 space-y-3 border-l-2 border-brand-100 pl-4">
          {part.threads.map((t) => (
            <Thread key={t.id} thread={t} labeled={part.threads.length > 1} version={part.trail.length} />
          ))}
        </div>
      )}
    </li>
  )
}

/** One designer's round: its steps and notes, read again whenever the row's trail grows, so it follows the designer live. */
function Thread({ thread, labeled, version }: { thread: SlideActivity['threads'][number]; labeled: boolean; version: number }) {
  const [messages, setMessages] = useState<ConversationMessageView[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let ignore = false
    fetchCarouselConversation({ data: { conversationId: thread.id } }).then(
      (r) => {
        if (ignore) return
        if (r.ok) setMessages(r.messages)
        setFailed(!r.ok)
      },
      () => {
        if (!ignore) setFailed(true)
      },
    )
    return () => {
      ignore = true
    }
  }, [thread.id, version])
  const parts = (messages ?? []).flatMap((m) => m.parts).filter((p) => p.type !== 'slide')
  return (
    <section aria-label={`Round ${thread.round}`}>
      {labeled && (
        <p className="mb-1.5 text-xs font-semibold text-zinc-500">
          Round {thread.round}
          {thread.feedback && `: ${thread.feedback}`}
        </p>
      )}
      {messages ? (
        <ol className="space-y-2">
          {parts.map((p, i) => (
            <Part key={i} part={p} active={false} />
          ))}
          {parts.length === 0 && <li className="text-xs text-zinc-500">Getting started on it…</li>}
        </ol>
      ) : (
        <p className="text-xs text-zinc-500">{failed ? 'These steps didn’t load. Close the slide and open it again to retry.' : 'Loading its steps…'}</p>
      )}
    </section>
  )
}
