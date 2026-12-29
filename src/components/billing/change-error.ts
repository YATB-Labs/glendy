import type { PlainKey } from '#/i18n/translate'
import type { setAutoReplyAddon } from '#/server/billing/subscription-changes'

type ChangeError = Extract<Awaited<ReturnType<typeof setAutoReplyAddon>>, { ok: false }>['error']

const COPY: Partial<Record<ChangeError, PlainKey>> = {
  payment_failed: 'billing.changePaymentFailed',
  payer_only: 'billing.changePayer',
  change_scheduled: 'billing.changeScheduled',
  addon_unavailable: 'billing.repliesUnavailable',
}

export const changeError = (error: ChangeError | undefined): PlainKey => (error && COPY[error]) ?? 'billing.changeFailed'
