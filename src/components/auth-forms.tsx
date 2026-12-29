import { useMatch, useNavigate, useRouter } from '@tanstack/react-router'
import { useState, type FormEvent, type ReactNode } from 'react'
import { useI18n } from '#/i18n/react'
import { authClient, authErrorMessage } from '#/lib/auth-client'
import { isServerRedirectPath, safeNextPath } from '#/lib/oauth-redirect'
import { resetPostHogIdentity } from '#/lib/posthog'
import { useTurnstile } from './turnstile'
import { Button, buttonClass, Divider, Field, FormError } from './ui'

/** For the pages with these forms: those under _guest, an invite's, a shared video's, the reset request and the account settings. */
export function usePublicConfig() {
  const guest = useMatch({ from: '/_guest', shouldThrow: false })?.loaderData
  const invite = useMatch({ from: '/invite', shouldThrow: false })?.loaderData
  const watch = useMatch({ from: '/watch', shouldThrow: false })?.loaderData
  const forgot = useMatch({ from: '/forgot-password', shouldThrow: false })?.loaderData
  const account = useMatch({ from: '/_app/account', shouldThrow: false })?.loaderData
  const config = guest ?? invite ?? watch ?? forgot ?? account
  if (!config) throw new Error('No public config on this page')
  return config
}

/** Where a sign-in goes on to without a safe `next` path. Its guard sends anyone who has finished onboarding home (`redirectFor`). */
const HOME = '/onboarding'

export function useGoHome(next?: string) {
  const navigate = useNavigate()
  const target = safeNextPath(next)
  return () => {
    if (!target) return navigate({ to: HOME })
    if (isServerRedirectPath(target)) {
      window.location.assign(target)
      return
    }
    return navigate({ href: target })
  }
}

export function GoogleButton({ next }: { next?: string }) {
  const { t } = useI18n()
  const { googleEnabled } = usePublicConfig()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!googleEnabled) return null

  async function onClick() {
    setPending(true)
    setError(null)
    const { error } = await authClient.signIn.social({ provider: 'google', callbackURL: safeNextPath(next) ?? HOME })
    if (error) {
      setError(authErrorMessage(t, error))
      setPending(false)
    }
  }

  return (
    <>
      <Button type="button" variant="secondary" onClick={onClick} disabled={pending}>
        {t('auth.continueGoogle')}
      </Button>
      <FormError message={error} />
      <Divider label={t('auth.or')} />
    </>
  )
}

/**
 * Turnstile-protected form that emails a sign-in code. Used for both login and sign-up, because an
 * account only exists once its email is proven with that code.
 */
export function SendCodeForm({
  submitLabel,
  children,
  email: fixedEmail,
  onSent,
}: {
  submitLabel: string
  children?: ReactNode
  /** The one address the page takes, when that is not the visitor's choice. */
  email?: string
  onSent: (email: string, form: FormData) => void
}) {
  const { t } = useI18n()
  const { turnstileSiteKey } = usePublicConfig()
  const turnstile = useTurnstile(turnstileSiteKey)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const email = String(form.get('email')).trim()
    setPending(true)
    setError(null)
    const { error } = await authClient.emailOtp
      .sendVerificationOtp({ email, type: 'sign-in' }, { headers: turnstile.headers })
      .catch(() => ({ error: {} }))
    turnstile.reset()
    setPending(false)
    if (error) return setError(authErrorMessage(t, error))
    onSent(email, form)
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label={t('auth.email')} name="email" type="email" autoComplete="email" defaultValue={fixedEmail} readOnly={fixedEmail !== undefined} required />
      {children}
      {turnstile.widget}
      <FormError message={error} />
      <Button type="submit" disabled={pending || !turnstile.token}>
        {submitLabel}
      </Button>
    </form>
  )
}

export function CodeForm({
  email,
  submitLabel,
  onSubmit,
  onBack,
}: {
  email: string
  submitLabel: string
  onSubmit: (otp: string) => Promise<string | null>
  /** Without it there is no other address to use. */
  onBack?: () => void
}) {
  const { t, rich } = useI18n()
  const [otp, setOtp] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handle(e: FormEvent) {
    e.preventDefault()
    setPending(true)
    setError(await onSubmit(otp.trim()).catch(() => t('common.somethingWrong')))
    setPending(false)
  }

  return (
    <form onSubmit={handle} className="space-y-4">
      <p className="text-sm text-zinc-600">
        {rich('auth.codeSent', { email: <span className="font-medium text-zinc-900">{email}</span> })}
      </p>
      <Field
        label={t('auth.code')}
        name="otp"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        autoFocus
        value={otp}
        onChange={(e) => setOtp(e.target.value)}
      />
      <FormError message={error} />
      <Button type="submit" disabled={pending || otp.trim().length !== 6}>
        {submitLabel}
      </Button>
      {onBack && (
        <button type="button" disabled={pending} onClick={onBack} className="w-full text-sm text-zinc-600 hover:text-zinc-900">
          {t('auth.otherEmail')}
        </button>
      )}
    </form>
  )
}

/** Signs out and loads the page again, for a page that another account can open. */
export function SwitchAccount({ variant, small }: { variant?: 'secondary'; small?: boolean }) {
  const { t } = useI18n()
  const router = useRouter()
  const [pending, setPending] = useState(false)

  async function signOut() {
    setPending(true)
    await authClient.signOut({ fetchOptions: { onSuccess: resetPostHogIdentity } })
    await router.invalidate()
  }

  const props = { type: 'button', disabled: pending, onClick: () => void signOut(), children: t('team.switchAccount') } as const
  return small ? <button {...props} className={buttonClass('secondary', 'sm')} /> : <Button {...props} variant={variant} />
}
