import { createFileRoute, notFound, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { InviteDialog, Invites } from '#/components/team/invites'
import { Members } from '#/components/team/members'
import { Button, CARD } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { canManage } from '#/lib/team'
import { fetchTeamPage } from '#/server/team/functions'

export const Route = createFileRoute('/_app/team')({
  loader: async () => {
    const page = await fetchTeamPage()
    if (!page.ok) throw notFound()
    return page
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('team.title') }] }),
  component: TeamPage,
})

const TABS = { members: 'team.membersTab', invites: 'team.invitesTab' } as const

function TeamPage() {
  const { brandId, brandName, role, members, invites, now } = Route.useLoaderData()
  const { t } = useI18n()
  const router = useRouter()
  const [tab, setTab] = useState<keyof typeof TABS>('members')
  const [inviting, setInviting] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const manager = canManage(role)
  const shown = manager ? tab : 'members'

  async function onChanged(words: string | null) {
    await router.invalidate()
    setNotice(words)
  }

  return (
    <main className="mx-auto max-w-4xl px-4 pt-10 pb-28">
      <div role="status">
        {notice && (
          <div className="mb-6 flex items-center gap-3 rounded-2xl bg-brand-50 py-2 ps-4 pe-2 text-sm font-medium text-brand-700">
            <p className="min-w-0 flex-1 wrap-anywhere">{notice}</p>
            <button type="button" aria-label={t('common.close')} onClick={() => setNotice(null)} className="size-11 flex-none cursor-pointer rounded-full text-lg hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9">
              {'×'}
            </button>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">{t('team.title')}</h1>
        {manager && <Button type="button" className="w-auto!" onClick={() => setInviting(true)}>{t('team.invitePeople')}</Button>}
      </div>
      {manager && (
        <div role="group" aria-label={t('team.title')} className="mt-6 flex gap-1">
          {(['members', 'invites'] as const).map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={shown === one}
              onClick={() => setTab(one)}
              className="h-11 cursor-pointer rounded-full px-4 text-sm font-medium text-zinc-600 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:bg-brand-50 aria-pressed:text-brand-700 sm:h-10"
            >
              {t(TABS[one])} <span className="tabular-nums opacity-70">{one === 'members' ? members.length : invites.length}</span>
            </button>
          ))}
        </div>
      )}
      <div className={`mt-4 ${CARD}`}>
        {shown === 'members' ? <Members brandId={brandId} teamName={brandName} mine={role} members={members} onChanged={onChanged} /> : <Invites invites={invites} mine={role} now={now} onChanged={onChanged} />}
      </div>
      {inviting && <InviteDialog brandId={brandId} mine={role} onClose={() => setInviting(false)} onChanged={onChanged} />}
    </main>
  )
}
