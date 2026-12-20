import { Link, createFileRoute } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { z } from 'zod'
import { CodeForm, GoogleButton, SendCodeForm, useGoHome, usePublicConfig } from '#/components/auth-forms'
import { useTurnstile } from '#/components/turnstile'
import { AuthCard, Button, Field, FormError } from '#/components/ui'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { authClient, authErrorMessage } from '#/lib/auth-client'

export const Route = createFileRoute('/_guest/login')({
  head: () => ({ meta: [{ title: 'Log in' }, { name: 'robots', content: 'noindex, nofollow' }] }),
  validateSearch: z.object({ next: z.string().optional().catch(undefined) }),
  component: LoginPage,
})

type Step = { kind: 'password' } | { kind: 'code-request' } | { kind: 'code-entry'; email: string }

function LoginPage() {
  const { next } = Route.useSearch()
  const [step, setStep] = useState<Step>({ kind: 'password' })
  const goHome = useGoHome(next)

  if (step.kind === 'code-entry') {
    return (
      <AuthCard title="Check your email">
        <CodeForm
          email={step.email}
          submitLabel="Log in"
          onBack={() => setStep({ kind: 'code-request' })}
          onSubmit={async (otp) => {
            const { error } = await authClient.signIn.emailOtp({ email: step.email, otp })
            if (error) return authErrorMessage(error)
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
      title="Log in"
      subtitle={
        FEATURE_FLAGS.signUp ? (
          <>
            New here?{' '}
            <Link to="/signup" className="font-medium text-brand-600 hover:text-brand-700">
              Create an account
            </Link>
          </>
        ) : (
          <>
            Invite-only during beta.{' '}
            <Link to="/" className="font-medium text-brand-600 hover:text-brand-700">
              Join the waitlist
            </Link>
          </>
        )
      }
    >
      <GoogleButton next={next} />
      {usingCode ? (
        <SendCodeForm submitLabel="Email me a code" onSent={(email) => setStep({ kind: 'code-entry', email })} />
      ) : (
        <PasswordForm next={next} />
      )}
      <button
        type="button"
        onClick={() => setStep(usingCode ? { kind: 'password' } : { kind: 'code-request' })}
        className="w-full text-sm text-zinc-600 hover:text-zinc-900"
      >
        {usingCode ? 'Use a password instead' : 'Email me a login code instead'}
      </button>
    </AuthCard>
  )
}

function PasswordForm({ next }: { next?: string }) {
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
    if (error) return setError(authErrorMessage(error))
    await goHome()
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label="Email" name="email" type="email" autoComplete="email" required />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      {turnstile.widget}
      <FormError message={error} />
      <Button type="submit" disabled={pending || !turnstile.token}>
        Log in
      </Button>
    </form>
  )
}
