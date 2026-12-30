// Outside _guest, because someone signed in who forgot their password comes here from their account settings.
import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { usePublicConfig } from '#/components/auth-forms'
import { useTurnstile } from '#/components/turnstile'
import { AuthCard, Button, buttonClass, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { sendResetLink } from '#/server/password-functions'
import { getPublicConfig } from '#/server/viewer'

export const Route = createFileRoute('/forgot-password')({
  beforeLoad: () => {
    if (!FEATURE_FLAGS.signIn) throw redirect({ to: '/' })
  },
  loader: () => getPublicConfig(),
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('auth.resetTitle') }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: ForgotPasswordPage,
})

const ERROR = { rate_limited: 'auth.errorRateLimited', captcha_failed: 'auth.errorCaptchaFailed' } as const satisfies Record<string, PlainKey>

function ForgotPasswordPage() {
  const { t } = useI18n()
  const [sentTo, setSentTo] = useState<string | null>(null)

  if (sentTo) {
    return (
      <AuthCard title={t('auth.checkEmailTitle')}>
        <p role="status" className="text-sm wrap-anywhere text-zinc-600">{t('auth.resetSent', { email: sentTo })}</p>
        <Link to="/login" className={`w-full ${buttonClass()}`}>{t('auth.backToLogin')}</Link>
      </AuthCard>
    )
  }
  return (
    <AuthCard title={t('auth.resetTitle')}>
      <RequestForm onSent={setSentTo} />
      <Link to="/login" className="block text-center text-sm text-zinc-600 hover:text-zinc-900">{t('auth.backToLogin')}</Link>
    </AuthCard>
  )
}

function RequestForm({ onSent }: { onSent: (email: string) => void }) {
  const { t } = useI18n()
  const { turnstileSiteKey } = usePublicConfig()
  const turnstile = useTurnstile(turnstileSiteKey)
  const send = useServerFn(sendResetLink)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!turnstile.token) return
    const email = String(new FormData(e.currentTarget).get('email')).trim()
    setPending(true)
    setError(null)
    const result = await send({ data: { email, turnstileToken: turnstile.token } }).catch(() => null)
    if (result?.ok) return onSent(email)
    turnstile.reset()
    setPending(false)
    setError(t(result ? ERROR[result.error] : 'common.somethingWrong'))
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
      <Field label={t('auth.email')} name="email" type="email" autoComplete="email" maxLength={254} required />
      {turnstile.widget}
      <FormError message={error} />
      <Button type="submit" disabled={pending || !turnstile.token}>{t('auth.sendResetLink')}</Button>
    </form>
  )
}
