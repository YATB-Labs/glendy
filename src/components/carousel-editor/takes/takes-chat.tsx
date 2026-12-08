// The focus room's chat with Glendy (docs/design/slide-takes.md): one per carousel, every slide's asks included. Each
// ask is the creator's turn, and Glendy's answer is its reply and how its takes are doing. The composer sends to the
// slide, or to the selected takes, shown as chips above it.
import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { buttonClass, TEXTAREA } from '#/components/ui'
import type { TakeError } from '#/lib/carousel'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'
import type { SlideTakes, TurnView } from '#/lib/takes'

const TURN_ERRORS: Record<TakeError, string> = {
  takes_failed: `${siteConfig.name} couldn't come up with takes just then.`,
  render_failed: `${siteConfig.name} couldn't draw those takes just then.`,
}

const CHIP = 'rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700'

type ChatProps = {
  room: SlideTakes
  /** The label of a take as a chip: "Slide 3" for the slide as it was, else "R1 · Big number". */
  label: (takeId: string, slideId: string) => string
  /** The composer's chips, from the selection. */
  chips: { id: string | null; label: string }[]
  onUnselect: (takeId: string) => void
  onSend: (text: string, parentTakeIds?: string[]) => Promise<boolean>
  error: string | null
}

/** How the turn's takes are doing: "✓ 3 takes in Round 1", or "1 ready · 2 writing". */
function progress(room: SlideTakes, turn: TurnView) {
  const takes = room.takes.filter((t) => t.requestId === turn.requestId)
  const round = room.rounds.find((r) => r.requestId === turn.requestId)
  if (!takes.length || !round) return null
  const count = (status: string) => takes.filter((t) => t.status === status).length
  if (count('ready') === takes.length) return { busy: false, text: `✓ ${plural(takes.length, 'take')} in Round ${round.number}` }
  const parts = [[count('ready'), 'ready'], [count('writing'), 'writing'], [count('failed'), 'couldn’t be made']] as const
  return { busy: count('writing') > 0, text: parts.flatMap(([n, word]) => (n ? [`${n} ${word}`] : [])).join(' · ') }
}

function Turn({ room, turn, label, onSend }: Pick<ChatProps, 'room' | 'label' | 'onSend'> & { turn: TurnView }) {
  const status = progress(room, turn)
  return (
    <>
      <li className="ml-auto flex w-fit max-w-[85%] flex-col items-end gap-1">
        <span className="flex flex-wrap justify-end gap-1">
          {turn.parentTakeIds.map((id) => (
            <span key={id} className={CHIP}>
              {label(id, turn.slideId)}
            </span>
          ))}
        </span>
        <p className="rounded-2xl rounded-tr-md bg-zinc-100 px-3 py-2 text-sm">{turn.text}</p>
      </li>
      <li className="space-y-1 text-sm">
        {turn.status === 'planning' && <Thinking />}
        {turn.status === 'failed' && (
          <p className="text-red-700">
            {TURN_ERRORS[turn.errorCode ?? 'takes_failed']}{' '}
            {turn.slideId === room.slideId && (
            <button type="button" onClick={() => void onSend(turn.text, turn.parentTakeIds)} className="font-semibold underline underline-offset-2 hover:text-red-900">
              Try again
            </button>
            )}
          </p>
        )}
        {turn.reply && <p className="rounded-2xl rounded-tl-md bg-brand-50 px-3 py-2 text-zinc-800">{turn.reply}</p>}
        {status && <p className={status.busy ? 'text-brand-700' : 'text-zinc-600'}>{status.text}</p>}
      </li>
    </>
  )
}

function Thinking() {
  return (
    <p className="flex items-center gap-2.5 font-medium text-zinc-900">
      <span className="size-5 shrink-0 rounded-full border-2 border-brand-100 border-t-brand-600 motion-safe:animate-spin" />
      Thinking…
    </p>
  )
}

export function TakesChat({ room, label, chips, onUnselect, onSend, error }: ChatProps) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const planning = room.turns.at(-1)?.status === 'planning'
  const slideNumber = room.strip.findIndex((s) => s.slideId === room.slideId) + 1
  const empty = !room.turns.some((t) => t.slideId === room.slideId)
  const send = async (text: string) => {
    if (!text.trim() || sending || planning) return
    setSending(true)
    if (await onSend(text.trim())) setDraft('')
    setSending(false)
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    void send(draft)
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e)
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ol aria-label={`Your conversation with ${siteConfig.name}`} aria-live="polite" className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 pb-4">
        {room.turns.map((turn) => (
          <Turn key={turn.requestId} room={room} turn={turn} label={label} onSend={onSend} />
        ))}
      </ol>
      <form onSubmit={submit} className="space-y-2 px-4 pt-3 pb-4">
        {empty && (
          <button type="button" disabled={sending || planning} onClick={() => void send('Show me new takes')} className={buttonClass('secondary', 'sm')}>
            Show me new takes
          </button>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-1.5">
          {chips.map((chip) =>
            chip.id ? (
              <button key={chip.id} type="button" onClick={() => onUnselect(chip.id!)} aria-label={`Remove ${chip.label}`} className={`${CHIP} hover:bg-brand-100`}>
                {chip.label} ×
              </button>
            ) : (
              <span key="slide" className={CHIP}>
                {chip.label}
              </span>
            ),
          )}
        </div>
        <textarea
          aria-label={`Message ${siteConfig.name}`}
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          disabled={sending}
          maxLength={1000}
          placeholder={chips.some((c) => c.id) ? 'Ask for takes on this take…' : `Ask for takes on slide ${slideNumber}…`}
          className={`${TEXTAREA} resize-none text-sm`}
        />
      </form>
    </div>
  )
}
