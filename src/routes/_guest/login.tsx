import { Link, createFileRoute } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { z } from 'zod'
import { CodeForm, GoogleButton, SendCodeForm, useGoHome, usePublicConfig } from '#/components/auth-forms'
import { useTurnstile } from '#/components/turnstile'
import { AuthCard, Button, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { authClient, authErrorMessage } from '#/lib/auth-client'

export const Route = createFileRoute('/_guest/login')({
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('auth.loginTitle') }, { name: 'robots', content: 'noindex, nofollow' }] }),
  validateSearch: z.object({ next: z.string().optional().catch(undefined) }),
  component: LoginPage,
})

type Step = { kind: 'password' } | { kind: 'code-request' } | { kind: 'code-entry'; email: string }

function LoginPage() {
  const { t, rich } = useI18n()
  const { next } = Route.useSearch()
  const [step, setStep] = useState<Step>({ kind: 'password' })
  const goHome = useGoHome(next)

  if (step.kind === 'code-entry') {
    return (
      <AuthCard title={t('auth.checkEmailTitle')}>
        <CodeForm
          email={step.email}
          submitLabel={t('auth.loginTitle')}
          onBack={() => setStep({ kind: 'code-request' })}
          onSubmit={async (otp) => {
            const { error } = await authClient.signIn.emailOtp({ email: step.email, otp })
            if (error) return authErrorMessage(t, error)
            await goHome()
            return null
          }}
        />
      </AuthCard>
    )
  }

  const usingCode = step.kind === 'code-request'
  return (
    <AuthCard
      title={t('auth.loginTitle')}
      subtitle={
        FEATURE_FLAGS.signUp
          ? rich('auth.newHere', {
              link: (words) => (
                <Link to="/signup" className="font-medium text-brand-600 hover:text-brand-700">
                  {words}
                </Link>
              ),
            })
          : t('auth.signupsClosed')
      }
    >
      <GoogleButton next={next} />
      {usingCode ? (
        <SendCodeForm submitLabel={t('auth.emailCode')} onSent={(email) => setStep({ kind: 'code-entry', email })} />
      ) : (
        <PasswordForm next={next} />
      )}
      <button
        type="button"
        onClick={() => setStep(usingCode ? { kind: 'password' } : { kind: 'code-request' })}
        className="w-full text-sm text-zinc-600 hover:text-zinc-900"
      >
        {t(usingCode ? 'auth.usePassword' : 'auth.useCode')}
      </button>
    </AuthCard>
  )
}

function PasswordForm({ next }: { next?: string }) {
  const { t } = useI18n()
  const { turnstileSiteKey } = usePublicConfig()
  const turnstile = useTurnstile(turnstileSiteKey)
  const goHome = useGoHome(next)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setPending(true)
    setError(null)
    const { error } = await authClient.signIn.email(
      { email: String(form.get('email')).trim(), password: String(form.get('password')) },
      { headers: turnstile.headers },
    )
    turnstile.reset()
    setPending(false)
    if (error) return setError(authErrorMessage(t, error))
    await goHome()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label={t('auth.email')} name="email" type="email" autoComplete="email" required />
      <div className="space-y-2">
        <Field label={t('auth.password')} name="password" type="password" autoComplete="current-password" required />
        <Link to="/forgot-password" className="block text-end text-sm font-medium text-brand-600 hover:text-brand-700">
          {t('auth.forgotPassword')}
        </Link>
      </div>
      {turnstile.widget}
      <FormError message={error} />
      <Button type="submit" disabled={pending || !turnstile.token}>
        {t('auth.loginTitle')}
      </Button>
    </form>
  )
}
