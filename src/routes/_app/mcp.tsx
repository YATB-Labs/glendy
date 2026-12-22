// MCP: server URL for connecting external agents via OAuth 2.1, free weekly MCP usage, the first-session prompt, the video tutorial, and connected agents.
import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { ConnectSteps, MainAction, useHandoffAgent, WaitingForSignIn } from '#/components/agent-handoff'
import { VideoPlayer } from '#/components/changelog'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, buttonClass, CARD, CopyButton, FormError } from '#/components/ui'
import { ONBOARDING_PROMPT } from '#/lib/agent-guide'
import { agentFor, HANDOFF_AGENTS, MCP_PAGE_AGENTS, previewOf, type HandoffAgentId } from '#/lib/agent-handoff'
import { siteConfig } from '#/lib/site'
import { disconnectMcpAgent, fetchMcpPage } from '#/server/mcp/functions'
import type { ConnectedAgentView } from '#/server/mcp/oauth'

export const Route = createFileRoute('/_app/mcp')({
  head: () => ({ meta: [{ title: 'MCP' }] }),
  loader: () => fetchMcpPage(),
  gcTime: 0,
  component: McpPage,
})

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const shortDateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })

function McpPage() {
  const { agents, endpoint, usage } = Route.useLoaderData()
  const planBrands = usage?.planBrands
  const router = useRouter()
  const disconnect = useServerFn(disconnectMcpAgent)

  // Only the remembered tab comes from the hook; which agents are connected comes from this page's loader.
  const handoff = useHandoffAgent(false)
  const agentId: HandoffAgentId = (MCP_PAGE_AGENTS as readonly HandoffAgentId[]).includes(handoff.agent) ? handoff.agent : 'claude'
  const connected = agentFor(agents.map((a) => a.clientName)).includes(agentId)
  const [setupAgain, setSetupAgain] = useState(false)
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // While the creator is connecting an agent, reload the page data so its sign-in shows up.
  const waiting = !connected && agentId !== 'other'
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void router.invalidate({ filter: (m) => m.routeId === '/_app/mcp' }), 3000)
    return () => clearInterval(timer)
  }, [waiting, router])

  async function onDisconnect(grantId: string) {
    setDisconnectingId(grantId)
    setError(null)
    try {
      await disconnect({ data: { grantId } })
      await router.invalidate()
    } catch {
      setError("Couldn't disconnect agent. Try again in a moment.")
    } finally {
      setDisconnectingId(null)
    }
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">MCP</h1>

      <section aria-labelledby="mcp-server-heading" className={`mt-6 space-y-4 p-5 sm:p-6 ${CARD}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="mcp-server-heading" className="text-base font-semibold">
            Connect an agent
          </h2>
          {usage && <UsagePill usage={usage} />}
        </div>

        {usage && planBrands !== 'all' && usage.used >= usage.limit && (
          <div
            role="status"
            data-testid="mcp-quota-exhausted-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <p>
              All {usage.limit} free MCP calls used this week.
              {planBrands === 'some' && ' Brands on a monthly plan keep working.'}
            </p>
            <Link to="/billing" className={buttonClass('primary', 'sm')}>
              Subscribe
            </Link>
          </div>
        )}

        <div role="tablist" aria-label="Agent" className="flex flex-wrap gap-1 rounded-3xl bg-zinc-100 p-1">
          {MCP_PAGE_AGENTS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={id === agentId}
              onClick={() => {
                setSetupAgain(false)
                handoff.setAgent(id)
              }}
              className="h-9 cursor-pointer rounded-full px-4 text-sm font-medium text-zinc-600 transition-colors hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 aria-selected:bg-white aria-selected:text-zinc-900 aria-selected:shadow-sm"
            >
              {HANDOFF_AGENTS[id].label}
            </button>
          ))}
        </div>

        {connected && !setupAgain ? (
          <Connected agent={agentId} onSetupAgain={() => setSetupAgain(true)} />
        ) : (
          <>
            <ConnectSteps agent={agentId} endpoint={endpoint} lastStep={<OnboardingPrompt />} />
            {waiting && (
              <div className="border-t border-zinc-100 pt-4">
                <WaitingForSignIn label={HANDOFF_AGENTS[agentId].label} />
              </div>
            )}
          </>
        )}
      </section>

      <VideoTutorial />

      <section aria-labelledby="connected-agents-heading" className="mt-8">
        <h2 id="connected-agents-heading" className="text-base font-semibold">
          Connected agents
        </h2>
        <div className="mt-3">
          <FormError message={error} />
        </div>
        {agents.length === 0 ? (
          <div className="mt-3 flex items-center gap-3.5 rounded-[20px] border-2 border-dashed border-zinc-200 p-4">
            <GlendyMark size={44} />
            <div className="text-sm">
              <p className="font-semibold">No agents connected yet</p>
            </div>
          </div>
        ) : (
          <ul className="mt-2 divide-y divide-zinc-100">
            {agents.map((agent) => (
              <AgentRow key={agent.grantId} agent={agent} disconnecting={disconnectingId === agent.grantId} onDisconnect={onDisconnect} />
            ))}
          </ul>
        )}
      </section>
    </main>
  )
}

/** The moment it works: the onboarding prompt, and the way to send it. */
function Connected({ agent, onSetupAgain }: { agent: HandoffAgentId; onSetupAgain: () => void }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <GlendyMark size={44} mood="happy" />
        <p className="text-lg font-semibold tracking-tight">{HANDOFF_AGENTS[agent].label} is connected</p>
        <button type="button" onClick={onSetupAgain} className="ml-auto cursor-pointer text-sm text-zinc-600 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500">
          Set up again
        </button>
      </div>
      <div className="space-y-2 text-sm font-medium">
        <OnboardingPrompt />
      </div>
      <MainAction key={agent} agent={agent} prompt={ONBOARDING_PROMPT} />
    </div>
  )
}

/** The last step of connecting: the first-session prompt, its first lines with the rest behind Show all. */
function OnboardingPrompt() {
  const [full, setFull] = useState(false)
  return (
    <>
      <p>Paste this prompt into a new chat</p>
      <div className="flex items-start gap-2 rounded-2xl bg-zinc-50 py-1 pr-1 pl-4 font-mono text-xs font-normal text-zinc-900 ring-1 ring-zinc-900/5">
        <div className="min-w-0 flex-1 py-2.5">
          <pre className="max-h-64 overflow-y-auto break-words whitespace-pre-wrap">{full ? ONBOARDING_PROMPT : previewOf(ONBOARDING_PROMPT)}</pre>
          <button type="button" aria-expanded={full} onClick={() => setFull(!full)} className="mt-1 cursor-pointer font-sans font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            {full ? 'Show less' : 'Show all'}
          </button>
        </div>
        <CopyButton text={ONBOARDING_PROMPT} label="Copy prompt" />
      </div>
    </>
  )
}

function VideoTutorial() {
  const url = siteConfig.tutorialVideoUrl
  return (
    <section aria-labelledby="video-tutorial-heading" className={`mt-6 space-y-4 p-5 sm:p-6 ${CARD}`}>
      <h2 id="video-tutorial-heading" className="text-base font-semibold">
        Video tutorial
      </h2>
      {url ? (
        <VideoPlayer url={url} format="long" title={`How to use ${siteConfig.name}`} />
      ) : (
        <p className="rounded-[20px] border-2 border-dashed border-zinc-200 p-4 text-sm font-medium text-zinc-600">Coming soon</p>
      )}
    </section>
  )
}

type Usage = NonNullable<Awaited<ReturnType<typeof fetchMcpPage>>['usage']>

function UsagePill({ usage }: { usage: Usage }) {
  if (usage.planBrands === 'all') {
    return (
      <Link
        to="/billing"
        data-testid="mcp-usage-pill"
        className="rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100"
      >
        Monthly plan
      </Link>
    )
  }
  const exhausted = usage.used >= usage.limit
  return (
    <span
      data-testid="mcp-usage-pill"
      className={`rounded-full px-3 py-1 text-xs font-medium tabular-nums ${
        exhausted ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-zinc-100 text-zinc-700'
      }`}
    >
      {usage.used} / {usage.limit} free MCP calls · Resets {shortDateFmt.format(new Date(usage.resetsAt))} UTC
    </span>
  )
}

function AgentRow({
  agent,
  disconnecting,
  onDisconnect,
}: {
  agent: ConnectedAgentView
  disconnecting: boolean
  onDisconnect: (grantId: string) => void
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-zinc-900">{agent.clientName}</p>
        <p className="text-xs text-zinc-500">
          <span className="font-mono">{agent.redirectHost}</span> · Connected {dateFmt.format(agent.createdAt)}
          {agent.lastUsedAt ? ` · Last used ${dateFmt.format(agent.lastUsedAt)}` : ''}
        </p>
      </div>
      <Button
        type="button"
        variant="dangerSoft"
        size="sm"
        className="w-auto!"
        disabled={disconnecting}
        onClick={() => onDisconnect(agent.grantId)}
      >
        {disconnecting ? 'Disconnecting…' : 'Disconnect'}
      </Button>
    </li>
  )
}
