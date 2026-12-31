import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { parseConnectReturn } from '#/components/connect-card'
import { GlendyMark } from '#/components/glendy-mark'
import { NoticeLine, RepliesAccount, RepliesNotes, repliesNotice, RepliesTabs } from '#/components/replies'
import { AccountRules } from '#/components/reply-rules'
import { useI18n } from '#/i18n/react'
import { buttonClass, CARD } from '#/components/ui'
import { getRepliesPage } from '#/server/replies/functions'

export const Route = createFileRoute('/_app/replies/')({
  // The OAuth callback lands here after "Allow replies" with ?platform=instagram&...
  validateSearch: parseConnectReturn,
  loader: async () => {
    const result = await getRepliesPage({ data: {} })
    // Off (COMMENT_AUTO_REPLY_ENABLED) or no brand: the page doesn't exist.
    if (!result.ok) throw notFound()
    return result
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navReplies') }] }),
  component: RepliesPage,
})

function RepliesPage() {
  const { brand, accounts } = Route.useLoaderData()
  const i18n = useI18n()
  const { t } = i18n
  const notice = repliesNotice(i18n, Route.useSearch(), accounts)
  // One delight moment per screen: the mascot cheers on the first account still waiting for a rule.
  const firstEmpty = accounts.find((a) => a.rules.length === 0 && (a.replies === 'on' || a.replies === 'pending'))
  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">{t('common.navReplies')}</h1>
      <p className="mt-1 text-sm text-zinc-600">
        {t('replies.pageIntro')}
      </p>
      <RepliesTabs current="rules" />
      {notice && <NoticeLine notice={notice} />}
      {accounts.length === 0 ? (
        <div className="mt-10 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
          <GlendyMark size={72} className="mx-auto" />
          <h2 className="mt-4 text-lg font-semibold tracking-tight">{t('replies.pageNoAccountTitle')}</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">
            {t('replies.pageNoAccountText')}
          </p>
          <div className="mt-6">
            <Link to="/accounts" className={buttonClass()}>
              {t('replies.pageConnect')}
            </Link>
          </div>
        </div>
      ) : (
        <>
          <ul aria-label={t('replies.pageAccounts')} className="mt-8 space-y-3">
            {accounts.map((a) => (
              <li key={a.connectionId} aria-label={a.handle ? `@${a.handle}` : t('replies.instagramAccount')} className={`p-4 ${CARD}`}>
                <RepliesAccount account={a} brandId={brand.id} />
                <AccountRules account={a} mascot={a === firstEmpty} />
              </li>
            ))}
          </ul>
          <RepliesNotes />
        </>
      )}
    </main>
  )
}
