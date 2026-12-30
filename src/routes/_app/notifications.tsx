// What the signed-in user is notified about in one team. Not found for someone with nothing to choose.
import { createFileRoute, notFound, redirect, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { CARD, FormError, SwitchField } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { NotificationType } from '#/lib/notifications'
import { fetchNotificationSettings, setNotificationEmailFn } from '#/server/notifications/functions'
import { switchTeam } from '#/server/team/functions'

export const Route = createFileRoute('/_app/notifications')({
  validateSearch: z.object({ brand: z.string().optional().catch(undefined) }),
  // The link in an email is about one team, and also makes it the team the app shows.
  beforeLoad: async ({ search, location }) => {
    if (search.brand && (await switchTeam({ data: { brandId: search.brand } })).switched) throw redirect({ href: location.href, reloadDocument: true })
  },
  loaderDeps: ({ search }) => ({ brandId: search.brand }),
  loader: async ({ deps }) => {
    const settings = await fetchNotificationSettings({ data: deps })
    if (!settings.ok || settings.emails.length === 0) throw notFound()
    return settings
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('notifications.title') }] }),
  component: NotificationsPage,
})

const LABEL = {
  video_guest_comment: 'notifications.videoGuestComment',
  video_access_request: 'notifications.videoAccessRequest',
} as const satisfies Record<NotificationType, PlainKey>

function NotificationsPage() {
  const { t } = useI18n()
  const { brandId, brandName, emails } = Route.useLoaderData()
  const router = useRouter()
  // What is being saved, on top of what the server said last.
  const [saving, setSaving] = useState<{ brandId: string; type: NotificationType; enabled: boolean }[]>([])
  const [failed, setFailed] = useState(false)
  const pending = (type: NotificationType) => saving.find((one) => one.brandId === brandId && one.type === type)

  // A switch that is being saved ignores clicks. It isn't disabled, because that takes the keyboard's focus from it.
  async function change(type: NotificationType, enabled: boolean) {
    if (pending(type)) return
    const change = { brandId, type, enabled }
    setSaving((now) => [...now, change])
    setFailed(false)
    const result = await setNotificationEmailFn({ data: change }).catch(() => null)
    if (result?.ok) await router.invalidate({ sync: true, filter: (match) => match.routeId === Route.id })
    else setFailed(true)
    setSaving((now) => now.filter((one) => one !== change))
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">{t('notifications.title')}</h1>
      <section className={`mt-6 space-y-5 p-6 ${CARD}`}>
        <h2 className="font-semibold wrap-anywhere">{t('notifications.emailFor', { team: brandName })}</h2>
        {emails.map(({ type, enabled }) => (
          <SwitchField key={type} label={t(LABEL[type])} checked={pending(type)?.enabled ?? enabled} onChange={(on) => void change(type, on)} />
        ))}
        <FormError message={failed ? t('notifications.saveFailed') : null} />
      </section>
    </main>
  )
}
