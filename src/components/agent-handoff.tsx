// Handing a carousel to the creator's own agent. While Glendy's own agent is off, Convert and Create from scratch open
// this sheet: a ready prompt to paste into any connected agent, or, with none connected, how to connect one. The sheet
// starts nothing; the agent does, with convert_post or create_carousel. ConnectAgent, how to connect one, is also on the MCP page and in onboarding.
// "Connected" means the same everywhere: the agent has called verify_connection.
import { useServerFn } from '@tanstack/react-start'
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import { useGlendyAgentEnabled } from '#/components/app-nav'
import { Cover } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { StylePicker } from '#/components/style-picker'
import { Button } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { carouselPrompt, previewOf, scratchPrompt, setupPrompt } from '#/lib/agent-handoff'
import type { Day } from '#/lib/calendar'
import type { PostSummary } from '#/server/carousel/conversions'
import { fetchConnectedAgents } from '#/server/mcp/functions'
import type { StyleListItem } from '#/server/styles/styles'

const POLL_MS = 3000

/** Whether Glendy's own agent is on. Off, the creator's agent makes the carousels. Read once, in the app shell. */
export { useGlendyAgentEnabled }

export type Connections = Awaited<ReturnType<typeof fetchConnectedAgents>>

/** The account's agents, read again every few seconds while `waiting` says so. Browsers slow the timers of a hidden tab, so it also reads when the creator comes back from their agent. */
export function useConnections(waiting: (now: Connections) => boolean, initial: Connections | null = null) {
  const read = useServerFn(fetchConnectedAgents)
  const [found, setFound] = useState(initial)
  const [failed, setFailed] = useState(false)
  const polling = !found || waiting(found)

  const load = useCallback(
    async (isLive: () => boolean) => {
      try {
        const now = await read()
        if (!isLive()) return
        setFound(now)
        setFailed(false)
      } catch {
        if (isLive()) setFailed(true)
      }
    },
    [read],
  )

  useEffect(() => {
    if (!polling) return
    let live = true
    const tick = () => void load(() => live)
    const onVisible = () => document.visibilityState === 'visible' && tick()
    tick()
    const timer = setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [polling, load])

  return { found, failed, reload: () => load(() => true) }
}

export const verified = ({ agents }: Pick<Connections, 'agents'>) => agents.filter((a) => a.verifiedAt)

type HandoffPost = Pick<PostSummary, 'id' | 'hasCover' | 'caption' | 'permalink'>

/** `post` is the video to convert, or null for a carousel from scratch. `day` is the calendar day it was started from. */
export function HandoffSheet({ brandId, post, day, onClose }: { brandId: string; post: HandoffPost | null; day?: Day; onClose: () => void }) {
  const titleId = useId()
  const { t } = useI18n()

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      {post ? (
        <div className="flex items-center gap-3 pe-10">
          <Cover post={post} className="w-9 rounded-lg" />
          <div className="min-w-0">
            <p className="text-xs text-zinc-500">{t('mcp.handoffEyebrow')}</p>
            <h2 id={titleId} className="truncate font-semibold">
              {post.caption || t('mcp.handoffUntitled')}
            </h2>
          </div>
        </div>
      ) : (
        <h2 id={titleId} className="pe-10 text-lg font-semibold tracking-tight">
          {t('carousels.scratchButton')}
        </h2>
      )}
      <div className="mt-5 space-y-5">
        <WhenConnected>
          <StyledPrompt brandId={brandId} post={post} day={day} />
        </WhenConnected>
      </div>
    </Dialog>
  )
}

/** Shows `children` once an agent is connected, and how to connect one until then. */
export function WhenConnected({ children }: { children: ReactNode }) {
  const { found, failed } = useConnections((now) => verified(now).length === 0)
  const { t } = useI18n()
  if (found) return verified(found).length > 0 ? children : <ConnectFirst connections={found} failed={failed} />
  return (
    <p role="status" className="flex items-center gap-2.5 text-sm text-zinc-600">
      <GlendyMark size={32} mood={failed ? 'error' : 'thinking'} />
      {t(failed ? 'mcp.handoffCheckFailed' : 'common.loading')}
    </p>
  )
}

/** A style, and the prompt that names it. */
function StyledPrompt({ brandId, post, day }: { brandId: string; post: HandoffPost | null; day?: Day }) {
  // Names the board the agent makes. A new sheet is a new hand-off, so a new board.
  const [requestId] = useState(() => crypto.randomUUID())
  const [styles, setStyles] = useState<StyleListItem[]>([])
  // A style id, STYLE_NONE for none, or '' until the styles are read.
  const [chosen, setChosen] = useState('')
  const [styleError, setStyleError] = useState<string | null>(null)
  const { t } = useI18n()
  const picked = styles.find((s) => s.id === chosen)
  const handoff = { brandId, requestId, day, style: picked ? { id: picked.id, title: picked.title } : null }

  return (
    <>
      <div className="space-y-1.5">
        <StylePicker
          brandId={brandId}
          value={chosen}
          onChange={setChosen}
          onStylesChange={setStyles}
          onError={setStyleError}
          noneOption={{ label: t('mcp.handoffStyleNone'), detail: t(post ? 'mcp.handoffStyleNoneDetail' : 'mcp.handoffStyleNoneTopic') }}
          defaultToNone
        />
        {styleError && <p className="text-xs text-red-700">{styleError}</p>}
      </div>
      <PromptToPaste prompt={post ? carouselPrompt({ ...handoff, post }) : scratchPrompt(handoff)} />
    </>
  )
}

/** No agent is connected, so a prompt would do nothing: how to connect one, until it has. */
function ConnectFirst({ connections, failed }: { connections: Connections; failed: boolean }) {
  const { t } = useI18n()
  return (
    <>
      <div className="flex items-center gap-2.5">
        <GlendyMark size={32} />
        <p className="text-sm font-semibold">{t('mcp.handoffConnectFirst')}</p>
      </div>
      <ConnectAgent connections={connections} failed={failed} />
    </>
  )
}

/** A prompt to paste into the creator's AI app: its first lines, the rest behind Show all, and a copy button. */
export function PromptToPaste({ prompt, label, onCopy }: { prompt: string; label?: string; onCopy?: () => void }) {
  const [full, setFull] = useState(false)
  // The prompt last copied: a new style makes a new prompt, not copied yet.
  const [copied, setCopied] = useState<string | null>(null)
  const { t } = useI18n()
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{label ?? t('mcp.pagePastePrompt')}</p>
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
              onCopy?.()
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

/** How to connect an agent, whichever it is: one prompt that has it add glendy, sign in and call verify_connection, and a line that follows it. The caller reads `connections` and shows what comes after. */
export function ConnectAgent({ connections, failed, onCopy }: { connections: Connections; failed: boolean; onCopy?: () => void }) {
  const { t } = useI18n()
  const signedIn = connections.agents.some((a) => !a.verifiedAt)
  // With an agent connected already, another one is optional, so nothing is waiting for it.
  const waiting = verified(connections).length === 0
  return (
    <div className="space-y-4">
      <PromptToPaste prompt={setupPrompt(absoluteUrl(connections.endpoint))} label={t('mcp.connectPaste')} onCopy={onCopy} />
      {(failed || signedIn || waiting) && (
        <p role="status" className="flex items-center gap-2 text-sm text-zinc-600">
          <span aria-hidden className={`size-2 flex-none rounded-full motion-safe:animate-pulse ${signedIn ? 'bg-brand-500' : 'bg-amber-400'}`} />
          {failed ? t('mcp.handoffCheckFailed') : signedIn ? t('mcp.connectChecking') : t('mcp.connectWaiting')}
        </p>
      )}
    </div>
  )
}
