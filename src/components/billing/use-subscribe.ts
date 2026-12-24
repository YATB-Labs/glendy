import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { useI18n } from '#/i18n/react'
import { subscribeCallPlan } from '#/server/billing/functions'

/** Opens Stripe Checkout for the monthly plan: in this tab, or in a new one where leaving the page would lose unsaved work. */
export function useSubscribe(brandId: string, newTab = false) {
  const { t } = useI18n()
  const startCheckout = useServerFn(subscribeCallPlan)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function subscribe() {
    setPending(true)
    setError(null)
    // Browsers block a tab opened after the await.
    const tab = newTab ? window.open('', '_blank') : window
    const result = tab && (await startCheckout({ data: { brandId } }).catch(() => null))
    if (result?.ok) {
      if (newTab) {
        tab!.opener = null
        setPending(false)
      }
      // In this tab `pending` stays on until the browser leaves.
      tab!.location.assign(result.checkoutUrl)
      return true
    }
    if (newTab) tab?.close()
    setPending(false)
    setError(t(result?.error === 'plan_unavailable' ? 'billing.cardUnavailable' : 'billing.cardCheckoutFailed'))
    return false
  }

  return { subscribe, pending, error }
}
