// Handing a video to the creator's own agent. While Glendy's own agent is off, Convert opens this sheet: a ready
// prompt, a way into the creator's agent, and a wait for it to join the blank board Convert saved.
import { Link } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useGlendyAgentEnabled } from '#/components/app-nav'
import { Cover, ERROR_KEY, START_ERROR_KEY, STEP_KEYS, STEP_OF } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { StylePicker } from '#/components/style-picker'
import { Button, buttonClass, CopyButton, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { actorPresentation } from '#/lib/agent-actor'
import { agentCommand, agentFor, carouselPrompt, HANDOFF_AGENT_IDS, HANDOFF_AGENTS, previewOf, type Connect, type HandoffAgentId } from '#/lib/agent-handoff'
import type { ConversionError, ConversionStatus } from '#/lib/carousel'
import { siteConfig } from '#/lib/site'
import { fetchCarousel, fetchConversion, startConversion } from '#/server/carousel/functions'
import type { PostSummary } from '#/server/carousel/conversions'
import { fetchConnectedAgents } from '#/server/mcp/functions'
import type { StyleListItem } from '#/server/styles/styles'

const POLL_MS = 3000
const LAST_AGENT = `${siteConfig.name}:handoff-agent`

/** Whether Glendy's own agent is on. Off, Convert hands the video to the creator's agent. Read once, in the app shell. */
export { useGlendyAgentEnabled }

// The last agent used, in localStorage; a write tells every reader on the page.
const lastListeners = new Set<() => void>()
const subscribeLast = (listener: () => void) => (lastListeners.add(listener), () => void lastListeners.delete(listener))

/**
 * The agent a hand-off is for: the one the creator last used, else the first with a live grant, else Claude. While
 * `poll` is on, it reads the grants again every few seconds, for a creator who is connecting an agent right now.
 */
export function useHandoffAgent(poll: boolean) {
  const read = useServerFn(fetchConnectedAgents)
  const [grants, setGrants] = useState<{ connected: HandoffAgentId[]; endpoint: string } | null>(null)
  const last = useSyncExternalStore(subscribeLast, () => localStorage.getItem(LAST_AGENT), () => null)

  useEffect(() => {
    let live = true
    const load = () =>
      void read().then(
        (r) => live && setGrants({ connected: agentFor(r.clientNames), endpoint: r.endpoint }),
        () => {},
      )
    load()
    if (!poll) return () => void (live = false)
    const timer = setInterval(load, POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [read, poll])

  const connected = grants?.connected ?? []
  const agent = last && last in HANDOFF_AGENTS ? (last as HandoffAgentId) : (connected[0] ?? 'claude')
  return {
    agent,
    setAgent: (id: HandoffAgentId) => {
      localStorage.setItem(LAST_AGENT, id)
      lastListeners.forEach((listener) => listener())
    },
    connected,
    // Other has no sign-in to wait for.
    isConnected: agent === 'other' || connected.includes(agent),
    endpoint: grants?.endpoint ?? '/api/mcp',
  }
}

type HandoffPost = Pick<PostSummary, 'id' | 'hasCover' | 'caption'>

/** `onConverted` gets the conversion's id once its board is saved, even when the sheet has closed by then. */
export function HandoffSheet({ brandId, post, onClose, onConverted }: { brandId: string; post: HandoffPost; onClose: () => void; onConverted?: (conversionId: string) => void }) {
  const titleId = useId()
  // The board the prompt names. A new sheet is a new hand-off, so a new board.
  const [carouselId] = useState(() => crypto.randomUUID())
  const [styles, setStyles] = useState<StyleListItem[]>([])
  // A style id, STYLE_NONE for none, or '' until the styles are read.
  const [chosen, setChosen] = useState('')
  const [styleError, setStyleError] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  const [phase, setPhase] = useState<'choose' | 'wait'>('choose')
  const [conversionId, setConversionId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const start = useServerFn(startConversion)
  const agent = useHandoffAgent(phase === 'choose')
  const { t } = useI18n()
  const info = HANDOFF_AGENTS[agent.agent]

  const picked = styles.find((s) => s.id === chosen)
  const prompt = carouselPrompt({ video: post.caption || 'my video', carouselId, style: picked ? { id: picked.id, title: picked.title } : null })

  /**
   * The first use of the prompt saves the blank board it names. The same board again changes nothing. A creator still
   * connecting their agent stays on the connect step.
   */
  async function begin(wait = true) {
    if (wait) setPhase('wait')
    setError(null)
    const result = await start({ data: { brandId, postId: post.id, blankBoardId: carouselId } }).catch(() => null)
    if (!result?.ok) return setError(t(result ? START_ERROR_KEY[result.error] : ERROR_KEY.unknown))
    setConversionId(result.conversion.id)
    onConverted?.(result.conversion.id)
  }

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <div className="flex items-center gap-3 pe-10">
        <Cover post={post} className="w-9 rounded-lg" />
        <div className="min-w-0">
          <p className="text-xs text-zinc-500">{t('mcp.handoffEyebrow')}</p>
          <h2 id={titleId} className="truncate font-semibold">
            {post.caption || t('mcp.handoffUntitled')}
          </h2>
        </div>
      </div>
      {phase === 'choose' ? (
        <div className="mt-5 space-y-5">
          <div className="space-y-1.5">
            <StylePicker
              brandId={brandId}
              value={chosen}
              onChange={setChosen}
              onStylesChange={setStyles}
              onError={setStyleError}
              noneOption={{ label: t('mcp.handoffStyleNone'), detail: t('mcp.handoffStyleNoneDetail') }}
              defaultToNone
            />
            {styleError && <p className="text-xs text-red-700">{styleError}</p>}
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-3">
              <p className="text-sm font-medium">{t('mcp.handoffMakeWith')}</p>
              {agent.agent !== 'other' && agent.isConnected && (
                <p className="flex items-center gap-1.5 text-xs text-zinc-600">
                  <span aria-hidden className="size-2 rounded-full bg-emerald-500" />
                  {t('mcp.handoffConnected', { agent: info.label })}
                </p>
              )}
            </div>
            <div role="tablist" aria-label={t('mcp.handoffAgentTabs')} className="grid grid-cols-3 gap-1 rounded-3xl bg-zinc-100 p-1 text-sm">
              {HANDOFF_AGENT_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={id === agent.agent}
                  onClick={() => agent.setAgent(id)}
                  className="h-9 cursor-pointer truncate rounded-full px-2 text-zinc-600 transition-colors hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 aria-selected:bg-white aria-selected:text-zinc-900 aria-selected:shadow-sm"
                >
                  {HANDOFF_AGENTS[id].label}
                </button>
              ))}
            </div>
          </div>
          {!agent.isConnected && <ConnectStep agent={agent.agent} endpoint={agent.endpoint} />}
          <PromptCard prompt={prompt} full={full} onFull={setFull} onCopy={() => void begin(agent.isConnected)} />
          {agent.isConnected && <MainAction agent={agent.agent} prompt={prompt} onUse={() => void begin()} />}
        </div>
      ) : (
        <Waiting
          agent={agent.agent}
          prompt={prompt}
          carouselId={carouselId}
          conversionId={conversionId}
          startError={error}
          onRetry={() => void begin()}
          onChangeAgent={() => setPhase('choose')}
        />
      )}
    </Dialog>
  )
}

/** The prompt's first lines, with the rest behind Show all, and a copy icon. Always shown: it is what the agent gets. */
function PromptCard({ prompt, full, onFull, onCopy }: { prompt: string; full: boolean; onFull: (full: boolean) => void; onCopy?: () => void }) {
  const preview = previewOf(prompt)
  const cut = preview !== prompt
  const { t } = useI18n()
  return (
    <div className="rounded-3xl bg-zinc-50 p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{t('mcp.handoffPrompt')}</p>
        <CopyButton text={prompt} label={t('mcp.handoffCopyPrompt')} onCopy={onCopy} className="-me-2" />
      </div>
      <pre className="mt-1 max-h-64 overflow-y-auto font-mono text-xs/5 whitespace-pre-wrap text-zinc-700">{full ? prompt : preview}</pre>
      {cut && (
        <button type="button" onClick={() => onFull(!full)} className="mt-1 cursor-pointer text-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          {full ? t('mcp.handoffShowLess') : t('mcp.handoffShowAll', { count: prompt.length })}
        </button>
      )}
    </div>
  )
}

/** The one main action for a connected agent: open it with the prompt, or copy what to paste. */
export function MainAction({ agent, prompt, onUse }: { agent: HandoffAgentId; prompt: string; onUse?: () => void }) {
  const { label, open } = HANDOFF_AGENTS[agent]
  const [copied, setCopied] = useState(false)
  const { t } = useI18n()
  const copy = (text: string) => {
    void navigator.clipboard.writeText(text)
    setCopied(true)
    onUse?.()
  }
  if (open.kind === 'link') {
    return (
      <div className="space-y-2">
        <a href={open.url(prompt)} target="_blank" rel="noreferrer" onClick={onUse} className={`w-full ${buttonClass()}`}>
          {t('mcp.handoffOpenIn', { agent: label })}
        </a>
        <p className="text-center text-xs text-zinc-600">{t('mcp.handoffOpenHint')}</p>
      </div>
    )
  }
  if (open.kind === 'command') {
    const command = agentCommand(open.bin, prompt)
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2 rounded-full bg-zinc-900 py-1 pe-1 ps-4 font-mono text-xs text-zinc-100">
          <span className="min-w-0 flex-1 truncate">{command}</span>
          <button type="button" onClick={() => copy(command)} className="h-9 shrink-0 cursor-pointer rounded-full bg-brand-600 px-4 font-sans text-sm font-medium text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-white">
            {t(copied ? 'common.copied' : 'mcp.handoffCopyCommand')}
          </button>
        </div>
        <p className="text-center text-xs text-zinc-600">{t('mcp.handoffCommandHint')}</p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <Button type="button" onClick={() => copy(prompt)}>
        {t(copied ? 'common.copied' : 'mcp.handoffCopyPrompt')}
      </Button>
      <p className="text-center text-xs text-zinc-600">{t('mcp.handoffPasteHint')}</p>
    </div>
  )
}

const absoluteUrl = (endpoint: string) => (endpoint.startsWith('/') ? `${location.origin}${endpoint}` : endpoint)

/** `**bold**` for a label in the other app, `code` for a command or key. */
function Markup({ text }: { text: string }) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) =>
    part.startsWith('**') ? (
      <strong key={i} lang="en" className="font-semibold text-zinc-900">
        {part.slice(2, -2)}
      </strong>
    ) : part.startsWith('`') ? (
      <code key={i} className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-xs text-zinc-900">
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  )
}

/** A mono block with a copy button. */
export function CopyRow({ text, label }: { text: string; label: string }) {
  return (
    <div className="flex items-start gap-2 rounded-2xl bg-zinc-50 py-1 pe-1 ps-4 font-mono text-xs text-zinc-900 ring-1 ring-zinc-900/5">
      <pre className="min-w-0 flex-1 py-2.5 break-words whitespace-pre-wrap">{text}</pre>
      <CopyButton text={text} label={label} />
    </div>
  )
}

function NumberedStep({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="grid size-6 flex-none place-items-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-600 tabular-nums">{n}</span>
      <div className="min-w-0 flex-1 space-y-2 pt-0.5 text-sm text-zinc-700">{children}</div>
    </li>
  )
}

/** How to connect an agent, from the registry: numbered steps, a copy row or link under the ones that need it, then the note. `lastStep` adds a step after them. */
export function ConnectSteps({ agent, endpoint, lastStep }: { agent: HandoffAgentId; endpoint: string; lastStep?: ReactNode }) {
  const { steps, note }: Connect = HANDOFF_AGENTS[agent].connect
  const url = absoluteUrl(endpoint)
  const { t } = useI18n()
  return (
    <div className="space-y-3">
      <ol className="space-y-4">
        {steps.map((step, i) => (
          <NumberedStep key={i} n={i + 1}>
            <p>
              <Markup text={t(step.text)} />
            </p>
            {step.copy && <CopyRow text={step.copy.text(url)} label={t(step.copy.label)} />}
            {step.link && (
              <a href={step.link.url(url)} className={buttonClass()}>
                {t(step.link.label)}
              </a>
            )}
          </NumberedStep>
        ))}
        {lastStep && <NumberedStep n={steps.length + 1}>{lastStep}</NumberedStep>}
      </ol>
      {note && <p className="text-xs text-zinc-500">{t(note)}</p>}
    </div>
  )
}

/** The amber dot and line shown until the agent's sign-in lands. */
export function WaitingForSignIn({ label }: { label: string }) {
  const { t } = useI18n()
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-zinc-600">
      <span aria-hidden className="size-2 rounded-full bg-amber-400 motion-safe:animate-pulse" />
      {t('mcp.handoffWaitingSignIn', { agent: label })}
    </p>
  )
}

/** The hand-off sheet's connect step: a heading, the steps, and the wait. */
function ConnectStep({ agent, endpoint }: { agent: HandoffAgentId; endpoint: string }) {
  const { label } = HANDOFF_AGENTS[agent]
  const { t } = useI18n()
  return (
    <div className="space-y-4 rounded-3xl bg-zinc-50 p-4">
      <div className="flex items-center gap-2.5">
        <GlendyMark size={32} />
        <p className="text-sm font-semibold">
          {t('mcp.handoffConnectFirst', { agent: label })}
        </p>
      </div>
      <ConnectSteps agent={agent} endpoint={endpoint} />
      <WaitingForSignIn label={label} />
    </div>
  )
}

type Step = { label: string; state: 'done' | 'now' | 'next' }

function Waiting({
  agent,
  prompt,
  carouselId,
  conversionId,
  startError,
  onRetry,
  onChangeAgent,
}: {
  agent: HandoffAgentId
  prompt: string
  carouselId: string
  conversionId: string | null
  startError: string | null
  onRetry: () => void
  onChangeAgent: () => void
}) {
  const readConversion = useServerFn(fetchConversion)
  const readBoard = useServerFn(fetchCarousel)
  const [conversion, setConversion] = useState<{ status: ConversionStatus; errorCode: ConversionError | null }>({ status: 'queued', errorCode: null })
  // A new board is at revision 1. The agent's first edit makes it 2.
  const [revision, setRevision] = useState(1)
  const joined = revision > 1
  const { label } = HANDOFF_AGENTS[agent]
  const { t } = useI18n()
  const unnamed = agent === 'other'
  const name = unnamed ? t('mcp.handoffYourAgent') : label

  useEffect(() => {
    if (!conversionId || joined) return
    let live = true
    const tick = async () => {
      const [c, b] = await Promise.all([readConversion({ data: { conversionId } }).catch(() => null), readBoard({ data: { carouselId } }).catch(() => null)])
      if (!live) return
      if (c?.ok) setConversion({ status: c.conversion.status, errorCode: c.conversion.errorCode })
      if (b?.ok) setRevision(b.carousel.revision)
    }
    void tick()
    const timer = setInterval(() => void tick(), POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [conversionId, carouselId, joined, readConversion, readBoard])

  const failure = startError ?? (conversion.status === 'failed' ? t(ERROR_KEY[conversion.errorCode ?? 'unknown']) : null)
  if (failure) {
    return (
      <div className="mt-5 space-y-3">
        <FormError message={failure} />
        <Button type="button" onClick={onRetry}>
          {t('common.retry')}
        </Button>
        <button type="button" onClick={onChangeAgent} className="mx-auto block cursor-pointer text-sm text-zinc-600 hover:text-zinc-900">
          {t('mcp.handoffChangeAgent')}
        </button>
      </div>
    )
  }

  if (joined && conversionId) {
    const style = actorPresentation({ kind: 'mcp', clientName: agent === 'other' ? 'Agent' : label })
    return (
      <div className="mt-5 space-y-4">
        <div className={`rounded-3xl p-5 ${style.tint}`}>
          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold text-white ${style.bg}`}>
            <svg aria-hidden viewBox="0 0 16 16" className="size-3 fill-white">
              <path d="M3 2l10 5.2-4.2 1.3L7.3 13z" />
            </svg>
            {name}
          </span>
          <p role="status" className="mt-3 text-lg font-semibold">
            {unnamed ? t('mcp.handoffOnBoardYourAgent') : t('mcp.handoffOnBoard', { agent: label })}
          </p>
          <p className="text-sm text-zinc-700">{t('mcp.handoffOnBoardHint')}</p>
        </div>
        <Link to="/carousels/$conversionId/$carouselId" params={{ conversionId, carouselId }} className={`w-full ${buttonClass()}`}>
          {t('mcp.handoffOpenBoard')}
        </Link>
      </div>
    )
  }

  const at = STEP_OF[conversion.status]
  const steps: Step[] = [
    ...STEP_KEYS.slice(0, 3).map((key, i): Step => ({ label: t(key), state: i < at ? 'done' : i === at ? 'now' : 'next' })),
    { label: unnamed ? t('mcp.handoffJoinsYourAgent') : t('mcp.handoffJoins', { agent: label }), state: at >= 3 ? 'now' : 'next' },
  ]
  return (
    <div className="mt-5 space-y-4">
      <div className="flex items-center gap-3 rounded-3xl bg-brand-50 p-4">
        <GlendyMark size={40} mood="thinking" />
        <div className="text-sm">
          <p className="font-semibold text-brand-700">{unnamed ? t('mcp.handoffWaitingYourAgent') : t('mcp.handoffWaiting', { agent: label })}</p>
          <p className="text-zinc-700">{t('mcp.handoffWaitingHint')}</p>
        </div>
      </div>
      <ol className="space-y-2.5 text-sm">
        {steps.map((s) => (
          <li key={s.label} className={`flex items-center gap-2.5 ${s.state === 'next' ? 'text-zinc-400' : ''}`}>
            <span
              aria-hidden
              className={`grid size-5 flex-none place-items-center rounded-full text-xs ${
                s.state === 'done' ? 'bg-emerald-50 text-emerald-700' : s.state === 'now' ? 'border-2 border-brand-500 border-t-transparent motion-safe:animate-spin' : 'border-2 border-zinc-200'
              }`}
            >
              {s.state === 'done' && '✓'}
            </span>
            {s.label}
          </li>
        ))}
      </ol>
      <div className="flex items-center justify-between text-sm">
        <button type="button" onClick={onChangeAgent} className="h-9 cursor-pointer rounded-full px-3 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500">
          {t('mcp.handoffChangeAgent')}
        </button>
        <CopyButton text={prompt} label={t('mcp.handoffCopyAgain')} />
      </div>
    </div>
  )
}
