// Glendy's panel (docs/design/carousel-boards.md, "Glendy on a board"): a chat, in order: each creator message, then
// Glendy's replies, its words and each tool call as a step line with its status. On the board it is the board's chat,
// starting with the sources processed, with each carousel Glendy started as a step; in the editor, the steps Glendy took
// on that carousel. Live while Glendy works, with the reply in flight last, and kept afterwards.
import { useEffect, useRef } from 'react'
import { ERROR_COPY, STEPS, STEP_OF } from '#/components/carousel'
import type { ConversationMessageView, ConversationPart, StepStatus } from '#/lib/carousel'
import { siteConfig } from '#/lib/site'

type ConversationProps = {
  messages: ConversationMessageView[]
  /** "My video · TikTok · 0:48", under the creator's first message. */
  videoLine: string
  /** While Glendy works: what it is doing when no reply of its is live, such as "Thinking". Absent once it is done. */
  waiting?: string
  /** Keeps the newest line in view as lines arrive. Defaults to while Glendy works. */
  follow?: boolean
}

type Tone = 'active' | 'queued' | 'done' | 'failed'
const TONE: Record<StepStatus, Tone> = { writing: 'active', running: 'active', queued: 'queued', done: 'done', failed: 'failed' }
const MARKS = {
  done: ['bg-emerald-50 text-emerald-700', 'm3.5 8.5 3 3 6-7'],
  failed: ['bg-red-50 text-red-700', 'M8 4v5m0 3v.01'],
} as const
const LINE: Record<Tone, string> = { active: 'font-medium text-zinc-900', queued: 'text-zinc-500', done: 'text-zinc-600', failed: 'text-red-700' }

function StepIcon({ tone }: { tone: Tone }) {
  if (tone === 'active') return <span className="size-5 shrink-0 rounded-full border-2 border-brand-100 border-t-brand-600 motion-safe:animate-spin" />
  if (tone === 'queued') return <span className="size-5 shrink-0 rounded-full border-2 border-zinc-200" />
  const [look, path] = MARKS[tone]
  return (
    <span className={`flex size-5 shrink-0 items-center justify-center rounded-full ${look}`}>
      <svg viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
        <path d={path} />
      </svg>
    </span>
  )
}

/** A step line: under way with a spinner and an ellipsis, waiting its turn, done, or failed. */
function StepLine({ label, tone, detail }: { label: string; tone: Tone; detail?: string | null }) {
  return (
    <div aria-current={tone === 'active' ? 'step' : undefined} data-step={tone} className={`flex gap-2.5 text-sm ${LINE[tone]}`}>
      <StepIcon tone={tone} />
      <span className="min-w-0 pt-px">
        {tone === 'active' ? `${label}…` : label}
        {detail && <span className="block text-xs text-zinc-500">{detail}</span>}
      </span>
    </div>
  )
}

/** A processing step's line under its label: the stage while the video is prepped, or why it failed. */
function sourceDetail(source: NonNullable<Extract<ConversationPart, { type: 'step' }>['source']>) {
  if (source.status === 'failed') return ERROR_COPY[source.errorCode ?? 'unknown']
  return source.status === 'ready' ? null : STEPS[STEP_OF[source.status]]
}

function Part({ part }: { part: ConversationPart }) {
  if (part.type === 'text') return <p className="rounded-2xl rounded-tl-md bg-brand-50 px-3 py-2 text-sm text-zinc-800">{part.text}</p>
  return <StepLine label={part.label} tone={TONE[part.status]} detail={part.source ? sourceDetail(part.source) : part.detail} />
}

const scrollBox = (el: HTMLElement | null) => {
  for (let box = el?.parentElement; box; box = box.parentElement) if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box
  return null
}

/** Keeps the panel scrolled to its newest line while `following`, unless the creator scrolled up from it. */
function useFollow(following: boolean, content: unknown) {
  const list = useRef<HTMLOListElement>(null)
  const pinned = useRef(true)
  useEffect(() => {
    const box = scrollBox(list.current)
    if (!following || !box) return
    const onScroll = () => (pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48)
    box.addEventListener('scroll', onScroll, { passive: true })
    return () => box.removeEventListener('scroll', onScroll)
  }, [following])
  useEffect(() => {
    const box = scrollBox(list.current)
    if (following && box && pinned.current) box.scrollTop = box.scrollHeight
  }, [following, content])
  return list
}

export function Conversation({ messages, videoLine, waiting, follow = waiting !== undefined }: ConversationProps) {
  const list = useFollow(follow, messages)
  const thinking = messages.at(-1)?.thinking
  const under = waiting === undefined ? null : thinking === undefined ? waiting : thinking ? 'Thinking' : null
  return (
    <ol ref={list} aria-label={`Your conversation with ${siteConfig.name}`} aria-live="polite" className="space-y-3">
      {messages.map((message, i) =>
        message.role === 'user' ? (
          <li key={message.seq} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-tr-md bg-zinc-100 px-3 py-2 text-sm">
            {message.tags && (
              <span role="list" aria-label="Tagged" className="mb-1 flex flex-wrap gap-1">
                {message.tags.map((tag, n) => (
                  <span key={n} role="listitem" className="max-w-full truncate rounded-full bg-white px-2 py-0.5 text-xs font-medium text-brand-700">
                    {tag}
                  </span>
                ))}
              </span>
            )}
            {message.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ')}
            {i === 0 && <span className="mt-0.5 block truncate text-xs text-zinc-500">{videoLine}</span>}
          </li>
        ) : (
          <li key={message.seq} className="space-y-2">
            {message.parts.map((part, n) => (
              <Part key={part.type === 'step' ? part.id : n} part={part} />
            ))}
          </li>
        ),
      )}
      {under && (
        <li>
          <StepLine label={under} tone="active" />
        </li>
      )}
    </ol>
  )
}
