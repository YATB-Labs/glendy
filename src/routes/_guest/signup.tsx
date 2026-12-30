import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useRef, useState } from 'react'
import { CodeForm, GoogleButton, SendCodeForm, useGoHome } from '#/components/auth-forms'
import { AuthCard, Field } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { authClient, authErrorMessage } from '#/lib/auth-client'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '#/lib/password'
import { posthog } from '#/lib/posthog'
import { saveFirstPassword } from '#/server/password-functions'

export const Route = createFileRoute('/_guest/signup')({
  beforeLoad: () => {
    if (!FEATURE_FLAGS.signUp) throw redirect({ to: '/login' })
  },
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('auth.signupPageTitle') }] }),
  component: SignupPage,
})

function SignupPage() {
  const { t, rich } = useI18n()
  const [pending, setPending] = useState<{ email: string; password: string } | null>(null)

  if (pending) {
    return (
      <AuthCard title={t('auth.checkEmailTitle')}>
        <ConfirmCode {...pending} onBack={() => setPending(null)} />
      </AuthCard>
    )
  }

  return (
    <AuthCard
      title={t('auth.signupTitle')}
      subtitle={rich('auth.haveAccount', {
        link: (words) => (
          <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700">
            {words}
          </Link>
        ),
      })}
    >
      <GoogleButton />
      <SendCodeForm
        submitLabel={t('auth.createAccount')}
        onSent={(email, form) => {
          posthog.capture('signup_code_sent')
          setPending({ email, password: String(form.get('password')) })
        }}
      >
        <Field
          label={t('auth.password')}
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          maxLength={MAX_PASSWORD_LENGTH}
          required
        />
      </SendCodeForm>
    </AuthCard>
  )
}

/** Proves the email with the code (which creates the account), then attaches the chosen password. */
function ConfirmCode({ email, password, onBack }: { email: string; password: string; onBack: () => void }) {
  const { t } = useI18n()
  const goHome = useGoHome()
  const savePassword = useServerFn(saveFirstPassword)
  const signedIn = useRef(false)

  return (
    <CodeForm
      email={email}
      submitLabel={t('auth.createAccount')}
      onBack={onBack}
      onSubmit={async (otp) => {
        if (!signedIn.current) {
          const { error } = await authClient.signIn.emailOtp({ email, otp })
          if (error) return authErrorMessage(t, error)
          signedIn.current = true
        }
        // An account that already has a password keeps it.
        const saved = await savePassword({ data: { newPassword: password } }).catch(() => null)
        if (!saved || (!saved.ok && saved.error !== 'has_password')) return t('auth.passwordNotSaved')
        await goHome()
        return null
      }}
    />
  )
}
