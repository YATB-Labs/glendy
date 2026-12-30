// What the signed-in user is notified about in one team. Not found for someone with nothing to choose.
import { createFileRoute, notFound, redirect, useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { z } from 'zod'
import { AddWebhook, WebhookRow } from '#/components/notification-webhooks'
import { Button, CARD, FormError, SwitchField } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { NotificationType } from '#/lib/notifications'
import { fetchNotificationSettings, setNotificationEmailFn, setNotificationWebhookFn } from '#/server/notifications/functions'
import { switchTeam } from '#/server/team/functions'

export const Route = createFileRoute('/_app/notifications')({
  validateSearch: z.object({ brand: z.string().optional().catch(undefined) }),
  // The link in an email is about one team, and also makes it the team the app shows.
  beforeLoad: async ({ search, location }) => {
    if (search.brand && (await switchTeam({ data: { brandId: search.brand } })).switched) throw redirect({ href: location.href, reloadDocument: true })
  },
  loaderDeps: ({ search }) => ({ brandId: search.brand }),
  loader: async ({ deps }) => {
    // Before any change of this visit, when the server renders the page.
    const readAt = import.meta.env.SSR ? 0 : Date.now()
    const settings = await fetchNotificationSettings({ data: deps })
    if (!settings.ok || settings.emails.length === 0) throw notFound()
    return { ...settings, readAt }
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('notifications.title') }] }),
  component: NotificationsPage,
})

const LABEL = {
  video_guest_comment: 'notifications.videoGuestComment',
  video_access_request: 'notifications.videoAccessRequest',
} as const satisfies Record<NotificationType, PlainKey>

/** `key` names a switch. `savedAt` is infinite while it is being saved. */
type Change = { key: string; enabled: boolean; savedAt: number }

function NotificationsPage() {
  const { t } = useI18n()
  const { brandId, brandName, emails, webhooks, readAt } = Route.useLoaderData()
  const router = useRouter()
  // The team that a webhook is being added to. Another tab may change the team this page shows.
  const [addingTo, setAddingTo] = useState<string | null>(null)
  // The last change of each switch. It shows until the page has data that was read after it was saved.
  const [changes, setChanges] = useState<Change[]>([])
  const [failed, setFailed] = useState<string | null>(null)
  const refresh = (sync = false) => router.invalidate({ sync, filter: (match) => match.routeId === Route.id })

  /** The switches of someone's emails, or of a webhook. One that is being saved ignores clicks. It isn't disabled, because that takes the keyboard's focus from it. */
  function switches(of: string, types: { type: NotificationType; enabled: boolean }[], save: (change: { type: NotificationType; enabled: boolean }) => Promise<{ ok: boolean }>) {
    const changed = (key: string) => changes.find((one) => one.key === key && one.savedAt > readAt)
    async function change(type: NotificationType, enabled: boolean) {
      const key = `${of}/${type}`
      const before = changed(key)
      if (before?.savedAt === Infinity) return
      const put = (one?: Change) => setChanges((now) => [...now.filter((other) => other.key !== key), ...(one ? [one] : [])])
      put({ key, enabled, savedAt: Infinity })
      setFailed(null)
      const result = await save({ type, enabled }).catch(() => null)
      if (result?.ok) {
        put({ key, enabled, savedAt: Date.now() })
        void refresh()
      } else {
        put(before)
        setFailed(of)
        // Refused: it was deleted elsewhere, or is no longer theirs to change.
        if (result) void refresh()
      }
    }
    return (
      <>
        {types.map(({ type, enabled }) => (
          <SwitchField key={type} label={t(LABEL[type])} checked={changed(`${of}/${type}`)?.enabled ?? enabled} onChange={(on) => void change(type, on)} />
        ))}
        <FormError message={failed === of ? t('notifications.saveFailed') : null} />
      </>
    )
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">{t('notifications.title')}</h1>
      <section className={`mt-6 space-y-5 p-6 ${CARD}`}>
        <h2 className="font-semibold wrap-anywhere">{t('notifications.emailFor', { team: brandName })}</h2>
        {switches(brandId, emails, (change) => setNotificationEmailFn({ data: { brandId, ...change } }))}
      </section>
      {webhooks && (
        <section aria-labelledby="webhooks" className={`mt-6 p-6 ${CARD}`}>
          <div className="flex items-center justify-between gap-4">
            <h2 id="webhooks" className="font-semibold">{t('notifications.webhooks')}</h2>
            <Button type="button" variant="secondary" size="sm" className="w-auto! flex-none" onClick={() => setAddingTo(brandId)}>
              {t('notifications.webhookAdd')}
            </Button>
          </div>
          {webhooks.length === 0 && <p className="mt-3 text-sm text-zinc-600">{t('notifications.webhooksEmpty')}</p>}
          <ul className="mt-5 divide-y divide-zinc-100 empty:hidden">
            {webhooks.map((webhook) => (
              <WebhookRow key={webhook.id} webhook={webhook} onChanged={() => void refresh()}>
                {switches(webhook.id, webhook.types, (change) => setNotificationWebhookFn({ data: { webhookId: webhook.id, ...change } }))}
              </WebhookRow>
            ))}
          </ul>
        </section>
      )}
      {webhooks && addingTo === brandId && <AddWebhook brandId={brandId} onClose={() => setAddingTo(null)} onAdded={() => refresh(true)} />}
    </main>
  )
}
