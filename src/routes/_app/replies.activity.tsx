import { createFileRoute, Link, notFound, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { ActivityList, RepliesTabs } from '#/components/replies'
import { buttonClass, SELECT } from '#/components/ui'
import { REPLY_OUTCOMES, type ReplyOutcome } from '#/lib/replies'
import { getActivity, getRepliesPage } from '#/server/replies/functions'

const search = z.object({
  account: z.string().min(1).optional().catch(undefined),
  outcome: z.enum(REPLY_OUTCOMES).optional().catch(undefined),
  cursor: z
    .string()
    .regex(/^\d{1,15}:[\w-]+$/)
    .optional()
    .catch(undefined),
})

const OUTCOME_LABEL: Record<ReplyOutcome, string> = {
  sent: 'Sent',
  waiting: 'Sending or waiting',
  failed: 'Not sent',
  uncertain: 'Not confirmed',
  sent_as_text: 'Link sent as text',
}

export const Route = createFileRoute('/_app/replies/activity')({
  head: () => ({ meta: [{ title: 'Auto replies activity' }] }),
  validateSearch: search,
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const [page, activity] = await Promise.all([
      getRepliesPage({ data: {} }),
      getActivity({ data: { connectionId: deps.account, outcome: deps.outcome, cursor: deps.cursor } }),
    ])
    if (!page.ok || !activity.ok) throw notFound()
    return { accounts: page.accounts.map((a) => ({ connectionId: a.connectionId, handle: a.handle })), ...activity }
  },
  gcTime: 0,
  component: ActivityPage,
})

function ActivityPage() {
  const { accounts, events, next } = Route.useLoaderData()
  const { account, outcome, cursor } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  // A filter change starts again from the newest.
  const filter = (change: { account?: string; outcome?: ReplyOutcome }) =>
    navigate({ search: (s) => ({ account: s.account, outcome: s.outcome, ...change, cursor: undefined }) })
  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">Auto replies</h1>
      <RepliesTabs current="activity" />
      <div className="mt-6 flex flex-wrap gap-3">
        {accounts.length > 1 && (
          <select aria-label="Account" className={`${SELECT} w-auto!`} value={account ?? ''} onChange={(e) => filter({ account: e.target.value || undefined })}>
            <option value="">All accounts</option>
            {accounts.map((a) => (
              <option key={a.connectionId} value={a.connectionId}>
                {a.handle ? `@${a.handle}` : 'Instagram account'}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Outcome"
          className={`${SELECT} w-auto!`}
          value={outcome ?? ''}
          onChange={(e) => filter({ outcome: (e.target.value || undefined) as ReplyOutcome | undefined })}
        >
          <option value="">Every outcome</option>
          {REPLY_OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {OUTCOME_LABEL[o]}
            </option>
          ))}
        </select>
      </div>
      <ActivityList events={events} filtered={Boolean(account || outcome || cursor)} />
      {(cursor || next) && (
        <nav aria-label="More activity" className="mt-6 flex gap-3">
          {cursor && (
            <Link from={Route.fullPath} search={(s) => ({ ...s, cursor: undefined })} className={buttonClass('secondary')}>
              Newest
            </Link>
          )}
          {next && (
            <Link from={Route.fullPath} search={(s) => ({ ...s, cursor: next })} className={buttonClass('secondary')}>
              Older
            </Link>
          )}
        </nav>
      )}
    </main>
  )
}
