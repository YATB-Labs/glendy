// MCP: server URL for connecting external agents via OAuth 2.1, brand external agent call balances, and connected agents.
import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { Button, buttonClass, CARD, FormError } from '#/components/ui'
import { formatCalls } from '#/lib/billing'
import { siteConfig } from '#/lib/site'
import type { BrandCallBalanceView } from '#/server/billing/agent-calls'
import { disconnectMcpAgent, fetchMcpPage } from '#/server/mcp/functions'
import type { ConnectedAgentView } from '#/server/mcp/oauth'
import type { McpUsageView } from '#/server/mcp/quota'

export const Route = createFileRoute('/_app/mcp')({
  head: () => ({ meta: [{ title: 'MCP' }] }),
  loader: () => fetchMcpPage(),
  gcTime: 0,
  component: McpPage,
})

const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const shortDateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' })

function McpPage() {
  const { agents, endpoint, brandBalances, usage } = Route.useLoaderData()
  const router = useRouter()
  const disconnect = useServerFn(disconnectMcpAgent)

  const [copied, setCopied] = useState<'url' | 'cli' | null>(null)
  const [disconnectingId, setDisconnectingId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const cliCommand = `claude mcp add --transport http ${siteConfig.name} ${endpoint}`
  const singleBrand = brandBalances && brandBalances.length === 1 ? brandBalances[0] : null
  const multiBrands = brandBalances && brandBalances.length > 1 ? brandBalances : null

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
          {singleBrand && <BrandCallsPill brand={singleBrand} />}
          {!brandBalances && usage && <LegacyUsagePill usage={usage} />}
        </div>

        {singleBrand && singleBrand.calls === 0 && (
          <div
            role="status"
            data-testid="mcp-out-of-calls-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <p>This brand is out of external agent calls.</p>
            <Link to="/billing" search={{ brand: singleBrand.brandId }} className={buttonClass('primary', 'sm')}>
              Buy calls
            </Link>
          </div>
        )}

        {multiBrands && <BrandCallsList brands={multiBrands} />}

        {!brandBalances && usage && !usage.unlimited && usage.used >= usage.limit && (
          <div
            role="status"
            data-testid="mcp-quota-exhausted-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            <p>Sorry, you've run out of external agent calls. Please subscribe.</p>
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

function BrandCallsPill({ brand }: { brand: BrandCallBalanceView }) {
  const empty = brand.calls === 0
  return (
    <Link
      to="/billing"
      search={{ brand: brand.brandId }}
      data-testid="mcp-calls-pill"
      className={`rounded-full px-3 py-1 text-xs font-medium tabular-nums transition-colors ${
        empty ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
      }`}
    >
      {formatCalls(brand.calls)} external agent calls left
    </Link>
  )
}

function BrandCallsList({ brands }: { brands: BrandCallBalanceView[] }) {
  return (
    <div data-testid="mcp-brand-balances" className="rounded-2xl border border-zinc-100 bg-zinc-50/70 px-4 py-3">
      <p className="text-xs font-medium text-zinc-500">External agent calls</p>
      <ul className="mt-2 divide-y divide-zinc-100">
        {brands.map((b) => (
          <li key={b.brandId} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="truncate font-medium text-zinc-900">{b.brandName}</span>
            <div className="flex shrink-0 items-center gap-3">
              <span
                data-testid={`mcp-brand-balance-${b.brandId}`}
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums ${
                  b.calls === 0 ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-white text-zinc-700 ring-1 ring-zinc-200'
                }`}
              >
                {formatCalls(b.calls)} left
              </span>
              <Link to="/billing" search={{ brand: b.brandId }} className="text-xs font-medium text-brand-700 hover:underline">
                Buy calls
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

function LegacyUsagePill({ usage }: { usage: McpUsageView }) {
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
      {usage.used} / {usage.limit} external agent calls · Resets {shortDateFmt.format(new Date(usage.resetsAt))} UTC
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
