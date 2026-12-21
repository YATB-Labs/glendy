import { UsageBar } from '#/components/billing/usage-bar'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD } from '#/components/ui'
import { formatCalls } from '#/lib/billing'
import type { FreeWeeklyUsage } from '#/server/billing/agent-calls'

const resetFmt = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

/** `mascot` is off when the plan card below already shows one. */
export function FreeTierCard({ free, mascot }: { free: FreeWeeklyUsage; mascot: boolean }) {
  const exhausted = free.used >= free.limit
  return (
    <section aria-labelledby="free-tier-heading" data-testid="free-tier-card" className={`mt-6 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-3">
        {mascot && <GlendyMark size={44} mood={exhausted ? 'error' : 'idle'} />}
        <h2 id="free-tier-heading" className="text-lg font-semibold">
          Free
        </h2>
        <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
          {formatCalls(free.limit)} MCP calls / week
        </span>
      </div>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        {exhausted && (
          <p data-testid="free-tier-blocked" role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
            All {formatCalls(free.limit)} free MCP calls used this week. Subscribe below for 1M calls/mo, or wait for Monday's reset.
          </p>
        )}
        <div>
          <p data-testid="free-tier-usage" className="text-sm font-medium text-zinc-900 tabular-nums">
            {formatCalls(free.used)} / {formatCalls(free.limit)} free MCP calls this week
          </p>
          <UsageBar used={free.used} limit={free.limit} label="Free MCP calls used this week" full={exhausted} />
          <p data-testid="free-tier-reset" className="mt-2 text-sm text-zinc-600">
            Resets {resetFmt.format(new Date(free.resetsAt))} · 00:00 UTC
          </p>
          <p className="mt-1 text-xs text-zinc-500">Shared by your brands without a monthly plan.</p>
        </div>
      </div>
    </section>
  )
}
