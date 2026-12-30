// The webhooks on the Notifications page, for a team's owners and admins.
import { useServerFn } from '@tanstack/react-start'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Dialog } from '#/components/sheet'
import { Button, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { createNotificationWebhookFn, deleteNotificationWebhookFn } from '#/server/notifications/functions'
import type { createNotificationWebhook } from '#/server/notifications/webhooks'

const COPY = {
  invalid_url: 'notifications.webhookInvalidUrl',
  not_delivered: 'notifications.webhookNotDelivered',
  too_many: 'notifications.webhookTooMany',
  rate_limited: 'notifications.webhookRateLimited',
  forbidden: 'notifications.webhookForbidden',
  not_available: 'common.somethingWrong',
  not_found: 'common.somethingWrong',
} as const satisfies Record<Extract<Awaited<ReturnType<typeof createNotificationWebhook>>, { ok: false }>['error'], PlainKey>

const link = (href: string) => (words: ReactNode) => (
  <a href={href} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">
    {words}
  </a>
)

export function AddWebhook({ brandId, onClose, onAdded }: { brandId: string; onClose: () => void; onAdded: () => Promise<void> }) {
  const { t, rich } = useI18n()
  const create = useServerFn(createNotificationWebhookFn)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<PlainKey | null>(null)
  const title = useId()

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (saving) return
    // This one, because it may be closed and another one open by the time the message arrives.
    const dialog = e.currentTarget.closest('dialog')
    setSaving(true)
    setError(null)
    const result = await create({ data: { brandId, name, url } }).catch(() => null)
    if (result?.ok) {
      await onAdded()
      return dialog?.close()
    }
    setSaving(false)
    setError(result ? COPY[result.error] : 'common.somethingWrong')
  }

  return (
    <Dialog labelledBy={title} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
        <h2 id={title} className="pe-10 text-lg font-semibold">{t('notifications.webhookAdd')}</h2>
        <Field label={t('notifications.webhookName')} autoComplete="off" maxLength={60} placeholder={t('notifications.webhookNameHint')} value={name} onChange={(e) => setName(e.target.value)} autoFocus required />
        <div className="space-y-1.5">
          <Field label={t('notifications.webhookUrl')} type="url" dir="ltr" autoComplete="off" maxLength={2000} value={url} onChange={(e) => setUrl(e.target.value)} required />
          <p className="text-xs text-zinc-500">
            {rich('notifications.webhookWhere', { slack: link('https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks'), discord: link('https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks') })}
          </p>
        </div>
        <FormError message={error && t(error)} />
        <Button type="submit" disabled={saving || !name.trim() || !url.trim()}>{t(saving ? 'notifications.webhookAdding' : 'notifications.webhookAdd')}</Button>
      </form>
    </Dialog>
  )
}

/** One webhook: what it is, its switches as `children`, and Delete. */
export function WebhookRow({ webhook, onChanged, children }: { webhook: { id: string; name: string; site: string; failedAt: Date | null }; onChanged: () => void; children: ReactNode }) {
  const { t } = useI18n()
  const remove = useServerFn(deleteNotificationWebhookFn)
  // False once it was cancelled, which gives Delete the focus back.
  const [confirming, setConfirming] = useState<boolean>()
  const [deleting, setDeleting] = useState(false)
  const [failed, setFailed] = useState(false)
  const { name } = webhook

  async function confirm() {
    setDeleting(true)
    setFailed(false)
    const result = await remove({ data: { webhookId: webhook.id } }).catch(() => null)
    // It goes from the page with the new data, also when someone else deleted it first.
    if (result) onChanged()
    if (result?.ok || result?.error === 'not_found') return
    setDeleting(false)
    setFailed(true)
  }

  return (
    <li aria-label={name} className="space-y-4 py-5 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold wrap-anywhere"><bdi>{name}</bdi></h3>
          <p className="truncate text-xs text-zinc-500"><bdi>{webhook.site}</bdi></p>
        </div>
        {!confirming && (
          <Button type="button" variant="quietDanger" size="sm" className="-me-3 w-auto! flex-none" aria-label={t('notifications.webhookDelete', { name })} autoFocus={confirming === false} onClick={() => setConfirming(true)}>
            {t('common.delete')}
          </Button>
        )}
      </div>
      {webhook.failedAt && <p className="text-sm text-red-700">{t('notifications.webhookLost')}</p>}
      {children}
      {confirming && (
        <div role="alertdialog" aria-label={t('notifications.webhookConfirmDelete', { name })} className="flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-zinc-200 p-3 text-sm">
          <span className="me-auto wrap-anywhere text-zinc-700">{t('notifications.webhookConfirmDelete', { name })}</span>
          <Button type="button" variant="secondary" size="sm" className="w-auto!" autoFocus disabled={deleting} onClick={() => setConfirming(false)}>{t('common.cancel')}</Button>
          <Button type="button" variant="danger" size="sm" className="w-auto!" disabled={deleting} onClick={() => void confirm()}>{t('common.delete')}</Button>
        </div>
      )}
      <FormError message={failed ? t('common.somethingWrong') : null} />
    </li>
  )
}
