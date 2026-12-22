import { createFileRoute, Link, notFound, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { ActivityList, RepliesTabs } from '#/components/replies'
import { buttonClass, Picker } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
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

const OUTCOME_LABEL = {
  sent: 'replies.filterSent',
  waiting: 'replies.filterWaiting',
  failed: 'replies.filterFailed',
  uncertain: 'replies.filterUncertain',
  sent_as_text: 'replies.filterSentAsText',
} as const satisfies Record<ReplyOutcome, PlainKey>

export const Route = createFileRoute('/_app/replies/activity')({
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
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('replies.activityTitle') }] }),
  component: ActivityPage,
})

function ActivityPage() {
  const { accounts, events, next } = Route.useLoaderData()
  const { account, outcome, cursor } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const { t } = useI18n()
  // A filter change starts again from the newest.
  const filter = (change: { account?: string; outcome?: ReplyOutcome }) =>
    navigate({ search: (s) => ({ account: s.account, outcome: s.outcome, ...change, cursor: undefined }) })
  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">{t('common.navReplies')}</h1>
      <RepliesTabs current="activity" />
      <div className="mt-6 flex flex-wrap gap-3">
        {accounts.length > 1 && (
          <Picker
            label={t('replies.filterAccount')}
            hideLabel
            compact
            value={account ?? ''}
            options={[
              { value: '', label: t('replies.filterAllAccounts') },
              ...accounts.map((a) => ({ value: a.connectionId, label: a.handle ? `@${a.handle}` : t('replies.instagramAccount') })),
            ]}
            onChange={(value) => filter({ account: value || undefined })}
          />
        )}
        <Picker
          label={t('replies.filterOutcome')}
          hideLabel
          compact
          value={outcome ?? ''}
          options={[{ value: '', label: t('replies.filterAnyOutcome') }, ...REPLY_OUTCOMES.map((o) => ({ value: o, label: t(OUTCOME_LABEL[o]) }))]}
          onChange={(value) => filter({ outcome: (value || undefined) as ReplyOutcome | undefined })}
        />
      </div>
      <ActivityList events={events} filtered={Boolean(account || outcome || cursor)} />
      {(cursor || next) && (
        <nav aria-label={t('replies.activityPages')} className="mt-6 flex gap-3">
          {cursor && (
            <Link from={Route.fullPath} search={(s) => ({ ...s, cursor: undefined })} className={buttonClass('secondary')}>
              {t('replies.activityNewest')}
            </Link>
          )}
          {next && (
            <Link from={Route.fullPath} search={(s) => ({ ...s, cursor: next })} className={buttonClass('secondary')}>
              {t('replies.activityOlder')}
            </Link>
          )}
        </nav>
      )}
    </main>
  )
}
