// Glendy's panel (docs/design/carousel-editor.md, "Conversations"): the conversation that wrote the carousel, as the
// creator's request, Glendy's short notes, and its tool calls as a list of steps. Live while the draft is written, and
// kept in the editor afterwards.
import type { ConversationMessageView, ConversationPart } from '#/lib/carousel'
import { siteConfig } from '#/lib/site'

export type ConversationProps = {
  messages: ConversationMessageView[]
  /** "My video · TikTok · 0:48", under the request. */
  videoLine: string
  /** Glendy is still at it: the newest step shows as under way. */
  working: boolean
}

function StepIcon({ active }: { active: boolean }) {
  if (active) return <span className="size-5 shrink-0 rounded-full border-2 border-brand-100 border-t-brand-600 motion-safe:animate-spin" />
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
      <svg viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="m3.5 8.5 3 3 6-7" /></svg>
    </span>
  )
}

export function Conversation({ messages, videoLine, working }: ConversationProps) {
  const [request, ...replies] = messages
  const parts = replies.flatMap((m) => m.parts)
  const last = parts.reduce((at, p, i) => (p.type === 'activity' ? i : at), -1)
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-zinc-50 p-4">
        <p className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">Your request</p>
        <p className="mt-1 text-sm">{request?.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' ') || 'Turn this video into a carousel.'}</p>
        <p className="mt-0.5 truncate text-xs text-zinc-500">{videoLine}</p>
      </div>
      <ol aria-label={`What ${siteConfig.name} did`} aria-live="polite" className="space-y-2.5">
        {parts.map((part, i) => (
          <Part key={i} part={part} active={working && i === last} />
        ))}
        {working && last < 0 && (
          <li aria-current="step" className="flex gap-3 text-sm font-semibold">
            <StepIcon active />
            Watching your video and reading your style
          </li>
        )}
      </ol>
    </div>
  )
}

function Part({ part, active }: { part: ConversationPart; active: boolean }) {
  if (part.type === 'text') return <li className="rounded-2xl rounded-tl-md bg-brand-50 px-3 py-2 text-sm text-zinc-800">{part.text}</li>
  return (
    <li aria-current={active ? 'step' : undefined} className={`flex gap-3 text-sm ${active ? 'font-semibold' : 'text-zinc-700'}`}>
      <StepIcon active={active} />
      <span className="min-w-0 pt-px">{part.label}</span>
    </li>
  )
}
