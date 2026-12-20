// MCP: server URL for connecting external agents via OAuth 2.1, free weekly MCP usage, and connected agents.
import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, buttonClass, CARD, FormError } from '#/components/ui'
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
  const planBrands = usage ? planBrandsOf(usage) : 'none'
  const router = useRouter()
  const disconnect = useServerFn(disconnectMcpAgent)

  const [copied, setCopied] = useState<'url' | 'cli' | null>(null)
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cliCommand = `claude mcp add --transport http ${siteConfig.name} ${endpoint}`

  async function copy(text: string, which: 'url' | 'cli') {
    await navigator.clipboard.writeText(text).catch(() => undefined)
    setCopied(which)
  }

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

        {usage && !usage.unlimited && planBrands !== 'all' && usage.used >= usage.limit && (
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

        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-50 px-4 py-3 font-mono text-xs text-zinc-900">
          <span className="min-w-0 flex-1 break-all" data-testid="mcp-endpoint-url">
            {endpoint}
          </span>
          <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => copy(endpoint, 'url')}>
            {copied === 'url' ? 'Copied' : 'Copy URL'}
          </Button>
        </div>

        <div className="space-y-2 border-t border-zinc-100 pt-4 text-sm text-zinc-600">
          <p>
            <span className="font-medium text-zinc-900">Claude or ChatGPT:</span> Add a custom connector with the URL above, then sign in with your {siteConfig.name} account.
          </p>
          <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-50 px-4 py-2.5 font-mono text-xs text-zinc-700">
            <span className="min-w-0 flex-1 break-all">{cliCommand}</span>
            <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => copy(cliCommand, 'cli')}>
              {copied === 'cli' ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </div>
      </section>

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
              <p className="text-zinc-600">Add the URL above in Claude, ChatGPT, Cursor, or Codex to connect.</p>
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

type Usage = NonNullable<Awaited<ReturnType<typeof fetchMcpPage>>['usage']>

const planBrandsOf = (usage: Usage) => ('planBrands' in usage ? usage.planBrands : 'none')

function UsagePill({ usage }: { usage: Usage }) {
  if (!usage.unlimited && planBrandsOf(usage) === 'all') {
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
  if (usage.unlimited) {
    return (
      <span data-testid="mcp-usage-pill" className="rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">
        Unlimited external agent calls
      </span>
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
