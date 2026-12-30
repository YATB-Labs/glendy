// What the signed-in user is notified about in one team. Not found for someone with nothing to choose.
import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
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
  const loaded = Route.useLoaderData()
  // What was changed here counts until the page loads again: then another team may be shown, or an agent changed something.
  const [mine, setMine] = useState<{ over: typeof loaded; changed: Partial<Record<NotificationType, boolean>> }>({ over: loaded, changed: {} })
  const changed = mine.over === loaded ? mine.changed : {}
  const [saving, setSaving] = useState<NotificationType[]>([])
  const [failed, setFailed] = useState(false)

  // A switch that is being saved ignores clicks. It isn't disabled, because that takes the keyboard's focus from it.
  async function change(type: NotificationType, enabled: boolean) {
    if (saving.includes(type)) return
    setSaving((now) => [...now, type])
    setFailed(false)
    setMine({ over: loaded, changed: { ...changed, [type]: enabled } })
    const result = await setNotificationEmailFn({ data: { brandId: loaded.brandId, type, enabled } }).catch(() => null)
    if (!result?.ok) {
      setMine((now) => (now.over === loaded ? { over: loaded, changed: { ...now.changed, [type]: !enabled } } : now))
      setFailed(true)
    }
    setSaving((now) => now.filter((one) => one !== type))
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">{t('notifications.title')}</h1>
      <section className={`mt-6 space-y-5 p-6 ${CARD}`}>
        <h2 className="font-semibold wrap-anywhere">{t('notifications.emailFor', { team: loaded.brandName })}</h2>
        {loaded.emails.map(({ type, enabled }) => (
          <SwitchField key={type} label={t(LABEL[type])} checked={changed[type] ?? enabled} onChange={(on) => void change(type, on)} />
        ))}
        <FormError message={failed ? t('notifications.saveFailed') : null} />
      </section>
    </main>
  )
}
