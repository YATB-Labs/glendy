// Handing a video to the creator's own agent. While Glendy's own agent is off, Convert opens this sheet: a ready
// prompt and a way into the creator's agent. The sheet starts nothing; the agent does, with convert_post.
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useGlendyAgentEnabled } from '#/components/app-nav'
import { Cover } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { StylePicker } from '#/components/style-picker'
import { Button, buttonClass, CopyButton } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { agentCommand, agentFor, carouselPrompt, HANDOFF_AGENT_IDS, HANDOFF_AGENTS, previewOf, type Connect, type HandoffAgentId } from '#/lib/agent-handoff'
import { siteConfig } from '#/lib/site'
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
 * `poll` is on and that agent isn't connected, it reads the grants again every few seconds, for a creator who is
 * connecting it right now.
 */
export function useHandoffAgent(poll: boolean) {
  const read = useServerFn(fetchConnectedAgents)
  const [grants, setGrants] = useState<{ connected: HandoffAgentId[]; endpoint: string } | null>(null)
  const last = useSyncExternalStore(subscribeLast, () => localStorage.getItem(LAST_AGENT), () => null)

  const connected = grants?.connected ?? []
  const agent = last && last in HANDOFF_AGENTS ? (last as HandoffAgentId) : (connected[0] ?? 'claude')
  // Other has no sign-in to wait for.
  const isConnected = agent === 'other' || connected.includes(agent)
  const waiting = poll && !isConnected

  useEffect(() => {
    let live = true
    const load = () =>
      void read().then(
        (r) => live && setGrants({ connected: agentFor(r.clientNames), endpoint: r.endpoint }),
        () => {},
      )
    load()
    if (!waiting) return () => void (live = false)
    const timer = setInterval(load, POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [read, waiting])

  return {
    agent,
    setAgent: (id: HandoffAgentId) => {
      localStorage.setItem(LAST_AGENT, id)
      lastListeners.forEach((listener) => listener())
    },
    connected,
    isConnected,
    endpoint: grants?.endpoint ?? '/api/mcp',
  }
}

type HandoffPost = Pick<PostSummary, 'id' | 'hasCover' | 'caption' | 'permalink'>

export function HandoffSheet({ brandId, post, onClose }: { brandId: string; post: HandoffPost; onClose: () => void }) {
  const titleId = useId()
  // Names the board the agent makes. A new sheet is a new hand-off, so a new board.
  const [requestId] = useState(() => crypto.randomUUID())
  const [styles, setStyles] = useState<StyleListItem[]>([])
  // A style id, STYLE_NONE for none, or '' until the styles are read.
  const [chosen, setChosen] = useState('')
  const [styleError, setStyleError] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  const agent = useHandoffAgent(true)
  const { t } = useI18n()
  const info = HANDOFF_AGENTS[agent.agent]

  const picked = styles.find((s) => s.id === chosen)
  const prompt = carouselPrompt({ brandId, post, requestId, style: picked ? { id: picked.id, title: picked.title } : null })

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <div className="flex items-center gap-3 pr-10">
        <Cover post={post} className="w-9 rounded-lg" />
        <div className="min-w-0">
          <p className="text-xs text-zinc-500">{t('mcp.handoffEyebrow')}</p>
          <h2 id={titleId} className="truncate font-semibold">
            {post.caption || t('mcp.handoffUntitled')}
          </h2>
        </div>
      </div>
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
        <PromptCard prompt={prompt} full={full} onFull={setFull} />
        {agent.isConnected && <MainAction agent={agent.agent} prompt={prompt} />}
      </div>
    </Dialog>
  )
}

/** The prompt's first lines, with the rest behind Show all, and a copy icon. Always shown: it is what the agent gets. */
function PromptCard({ prompt, full, onFull }: { prompt: string; full: boolean; onFull: (full: boolean) => void }) {
  const preview = previewOf(prompt)
  const cut = preview !== prompt
  const { t } = useI18n()
  return (
    <div className="rounded-3xl bg-zinc-50 p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{t('mcp.handoffPrompt')}</p>
        <CopyButton text={prompt} label={t('mcp.handoffCopyPrompt')} className="-mr-2" />
      </div>
      <pre className="mt-1 max-h-64 overflow-y-auto font-mono text-xs/5 break-words whitespace-pre-wrap text-zinc-700">{full ? prompt : preview}</pre>
      {cut && (
        <button type="button" onClick={() => onFull(!full)} className="mt-1 cursor-pointer text-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
          {full ? t('mcp.handoffShowLess') : t('mcp.handoffShowAll', { count: prompt.length })}
        </button>
      )}
    </div>
  )
}

/** The one main action for a connected agent: open it with the prompt, or copy what to paste. */
export function MainAction({ agent, prompt }: { agent: HandoffAgentId; prompt: string }) {
  const { label, open } = HANDOFF_AGENTS[agent]
  const [copied, setCopied] = useState(false)
  const { t } = useI18n()
  const copy = (text: string) => {
    void navigator.clipboard.writeText(text)
    setCopied(true)
  }
  if (open.kind === 'link') {
    return (
      <div className="space-y-2">
        <a href={open.url(prompt)} target="_blank" rel="noreferrer" className={`w-full ${buttonClass()}`}>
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
        <div className="flex items-center gap-2 rounded-full bg-zinc-900 py-1 pr-1 pl-4 font-mono text-xs text-zinc-100">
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
    <div className="flex items-start gap-2 rounded-2xl bg-zinc-50 py-1 pr-1 pl-4 font-mono text-xs text-zinc-900 ring-1 ring-zinc-900/5">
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
