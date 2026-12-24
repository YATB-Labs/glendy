// Handing a video to the creator's own agent. While Glendy's own agent is off, Convert opens this sheet: a ready prompt
// to paste into any connected agent, or, with none connected, how to connect one. The sheet starts nothing; the agent
// does, with convert_post. The MCP page shares the tabs, the connect steps and the prompt box.
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useGlendyAgentEnabled } from '#/components/app-nav'
import { Cover } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { StylePicker } from '#/components/style-picker'
import { Button, CopyButton } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { carouselPrompt, HANDOFF_AGENT_IDS, HANDOFF_AGENTS, previewOf, type Connect, type HandoffAgentId } from '#/lib/agent-handoff'
import { siteConfig } from '#/lib/site'
import type { PostSummary } from '#/server/carousel/conversions'
import { fetchConnectedAgents } from '#/server/mcp/functions'
import type { StyleListItem } from '#/server/styles/styles'

const POLL_MS = 3000
const LAST_AGENT = `${siteConfig.name}:handoff-agent`

/** Whether Glendy's own agent is on. Off, Convert hands the video to the creator's agent. Read once, in the app shell. */
export { useGlendyAgentEnabled }

// The last agent tab picked, in localStorage; a write tells every reader on the page.
const lastListeners = new Set<() => void>()
const subscribeLast = (listener: () => void) => (lastListeners.add(listener), () => void lastListeners.delete(listener))
const pickAgent = (id: HandoffAgentId) => {
  localStorage.setItem(LAST_AGENT, id)
  lastListeners.forEach((listener) => listener())
}

/** The agent tab to show: the one the creator last picked, else `fallback`. */
export function useAgentTab(fallback: HandoffAgentId = 'claude') {
  const last = useSyncExternalStore(subscribeLast, () => localStorage.getItem(LAST_AGENT), () => null)
  return [last && last in HANDOFF_AGENTS ? (last as HandoffAgentId) : fallback, pickAgent] as const
}

/** Whether the account has any agent connected, read again every few seconds until it does. */
function useConnection() {
  const read = useServerFn(fetchConnectedAgents)
  const [found, setFound] = useState<{ connected: boolean; endpoint: string } | null>(null)
  const [failed, setFailed] = useState(false)
  const connected = found?.connected ?? false

  useEffect(() => {
    if (connected) return
    let live = true
    const load = () =>
      void read().then(
        (r) => {
          if (!live) return
          setFound({ connected: r.clientNames.length > 0, endpoint: r.endpoint })
          setFailed(false)
        },
        () => live && setFailed(true),
      )
    load()
    const timer = setInterval(load, POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [read, connected])

  return { found, failed }
}

type HandoffPost = Pick<PostSummary, 'id' | 'hasCover' | 'caption' | 'permalink'>

export function HandoffSheet({ brandId, post, onClose }: { brandId: string; post: HandoffPost; onClose: () => void }) {
  const titleId = useId()
  const { found, failed } = useConnection()
  const { t } = useI18n()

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
      <div className="mt-5 space-y-5">
        {found?.connected ? (
          <StyledPrompt brandId={brandId} post={post} />
        ) : found ? (
          <ConnectFirst endpoint={found.endpoint} />
        ) : (
          <p role="status" className="flex items-center gap-2.5 text-sm text-zinc-600">
            <GlendyMark size={32} mood={failed ? 'error' : 'thinking'} />
            {t(failed ? 'mcp.handoffCheckFailed' : 'common.loading')}
          </p>
        )}
      </div>
    </Dialog>
  )
}

/** A style, and the prompt that names it. */
function StyledPrompt({ brandId, post }: { brandId: string; post: HandoffPost }) {
  // Names the board the agent makes. A new sheet is a new hand-off, so a new board.
  const [requestId] = useState(() => crypto.randomUUID())
  const [styles, setStyles] = useState<StyleListItem[]>([])
  // A style id, STYLE_NONE for none, or '' until the styles are read.
  const [chosen, setChosen] = useState('')
  const [styleError, setStyleError] = useState<string | null>(null)
  const { t } = useI18n()
  const picked = styles.find((s) => s.id === chosen)

  return (
    <>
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
      <PromptToPaste prompt={carouselPrompt({ brandId, post, requestId, style: picked ? { id: picked.id, title: picked.title } : null })} />
    </>
  )
}

/** No agent is connected, so a prompt would do nothing: how to connect one, until its sign-in lands. */
function ConnectFirst({ endpoint }: { endpoint: string }) {
  const [agent, setAgent] = useAgentTab()
  const { t } = useI18n()
  return (
    <>
      <div className="flex items-center gap-2.5">
        <GlendyMark size={32} />
        <p className="text-sm font-semibold">{t('mcp.handoffConnectFirst')}</p>
      </div>
      <AgentTabs agent={agent} onPick={setAgent} />
      <ConnectSteps agent={agent} endpoint={endpoint} waiting />
    </>
  )
}

/** One tab per agent we know how to connect. */
export function AgentTabs({ agent, onPick }: { agent: HandoffAgentId; onPick: (id: HandoffAgentId) => void }) {
  const { t } = useI18n()
  return (
    <div role="tablist" aria-label={t('mcp.pageAgentTabs')} className="flex flex-wrap gap-1 rounded-3xl bg-zinc-100 p-1">
      {HANDOFF_AGENT_IDS.map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === agent}
          onClick={() => onPick(id)}
          className="h-9 cursor-pointer rounded-full px-4 text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 aria-selected:bg-white aria-selected:text-zinc-900 aria-selected:shadow-sm"
        >
          {id === 'other' ? t('mcp.otherLabel') : HANDOFF_AGENTS[id].label}
        </button>
      ))}
    </div>
  )
}

/** A prompt to paste into the creator's AI app: its first lines, the rest behind Show all, and a copy button. */
export function PromptToPaste({ prompt }: { prompt: string }) {
  const [full, setFull] = useState(false)
  // The prompt last copied: a new style makes a new prompt, not copied yet.
  const [copied, setCopied] = useState<string | null>(null)
  const { t } = useI18n()
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t('mcp.pagePastePrompt')}</p>
      <div className="rounded-2xl bg-zinc-50 p-4 ring-1 ring-zinc-900/5">
        <pre lang="en" dir="ltr" className="max-h-64 overflow-y-auto font-mono text-xs/5 break-words whitespace-pre-wrap text-zinc-900">
          {full ? prompt : previewOf(prompt)}
        </pre>
        <div className="mt-3 flex items-center justify-between gap-3">
          <button type="button" aria-expanded={full} onClick={() => setFull(!full)} className="cursor-pointer text-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            {t(full ? 'mcp.handoffShowLess' : 'mcp.pageShowAll')}
          </button>
          <Button
            type="button"
            size="sm"
            className="w-auto!"
            onClick={() => {
              void navigator.clipboard.writeText(prompt)
              setCopied(prompt)
            }}
          >
            {t(copied === prompt ? 'common.copied' : 'mcp.handoffCopyPrompt')}
          </Button>
        </div>
      </div>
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
function CopyRow({ text, label }: { text: string; label: string }) {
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

/** How to connect an agent, from the registry: numbered steps, a copy row under the ones that need it, then the note. `lastStep` adds a step after them, and `waiting` a line that says the page is watching for the sign-in. */
export function ConnectSteps({ agent, endpoint, lastStep, waiting }: { agent: HandoffAgentId; endpoint: string; lastStep?: ReactNode; waiting: boolean }) {
  const { label, connect } = HANDOFF_AGENTS[agent]
  const { steps, note }: Connect = connect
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
          </NumberedStep>
        ))}
        {lastStep && <NumberedStep n={steps.length + 1}>{lastStep}</NumberedStep>}
      </ol>
      {note && <p className="text-xs text-zinc-500">{t(note)}</p>}
      {waiting && (
        <p role="status" className="flex items-center gap-2 border-t border-zinc-100 pt-4 text-sm text-zinc-600">
          <span aria-hidden className="size-2 rounded-full bg-amber-400 motion-safe:animate-pulse" />
          {agent === 'other' ? t('mcp.handoffWaitingAny') : t('mcp.handoffWaitingSignIn', { agent: label })}
        </p>
      )}
    </div>
  )
}
