import { GlendyMark } from '#/components/glendy-mark'
import { CARD } from '#/components/ui'
import { formatCalls } from '#/lib/billing'
import type { FreeWeeklyUsage } from '#/server/billing/agent-calls'

const resetFmt = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })

export function FreeTierCard({ free }: { free: FreeWeeklyUsage }) {
  const exhausted = free.used >= free.limit
  return (
    <section aria-labelledby="free-tier-heading" data-testid="free-tier-card" className={`mt-6 p-5 sm:p-6 ${CARD}`}>
      <div className="flex flex-wrap items-center gap-3">
        <GlendyMark size={44} mood={exhausted ? 'error' : 'idle'} />
        <h2 id="free-tier-heading" className="text-lg font-semibold">
          Free
        </h2>
        <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
          {formatCalls(free.limit)} MCP calls / week
        </span>
      </div>

      <div className="mt-5 space-y-4 border-t border-zinc-100 pt-5">
        {exhausted && (
          <div data-testid="free-tier-blocked" role="alert" className="flex items-center gap-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
            <GlendyMark size={36} mood="error" />
            <span className="font-medium">
              All {formatCalls(free.limit)} free MCP calls used this week. Subscribe below for 1M calls/mo, or wait for Monday's reset.
            </span>
          </div>
        )}
        <div>
          <p data-testid="free-tier-usage" className="text-sm font-medium text-zinc-900 tabular-nums">
            {formatCalls(free.used)} / {formatCalls(free.limit)} free MCP calls this week
          </p>
          <div
            role="progressbar"
            aria-label="Free MCP calls used this week"
            aria-valuemin={0}
            aria-valuemax={free.limit}
            aria-valuenow={Math.min(free.used, free.limit)}
            className="mt-2 h-2.5 overflow-hidden rounded-full bg-zinc-100"
          >
            <div
              className={`h-full rounded-full motion-safe:transition-[width] motion-safe:duration-500 ${exhausted ? 'bg-red-600' : 'bg-brand-500'}`}
              style={{ width: `${Math.min(100, (free.used / free.limit) * 100)}%` }}
            />
          </div>
          <p data-testid="free-tier-reset" className="mt-2 text-sm text-zinc-600">
            Resets {resetFmt.format(new Date(free.resetsAt))} · 00:00 UTC
          </p>
          <p className="mt-1 text-xs text-zinc-500">Shared by your brands without a monthly plan.</p>
        </div>
      </div>
    </section>
  )
}
