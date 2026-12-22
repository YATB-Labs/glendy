import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useRef, useState } from 'react'
import { CodeForm, GoogleButton, SendCodeForm, useGoHome } from '#/components/auth-forms'
import { AuthCard, Field } from '#/components/ui'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { authClient, authErrorMessage } from '#/lib/auth-client'
import { posthog } from '#/lib/posthog'
import { setInitialPassword } from '#/server/viewer'

export const Route = createFileRoute('/_guest/signup')({
  beforeLoad: () => {
    if (!FEATURE_FLAGS.signUp) throw redirect({ to: '/login' })
  },
  head: () => ({ meta: [{ title: 'Create account' }] }),
  component: SignupPage,
})

const MIN_PASSWORD_LENGTH = 10

function SignupPage() {
  const [pending, setPending] = useState<{ email: string; password: string } | null>(null)

  if (pending) {
    return (
      <AuthCard title="Check your email">
        <ConfirmCode {...pending} onBack={() => setPending(null)} />
      </AuthCard>
    )
  }

  return (
    <AuthCard
      title="Create your account"
      subtitle={
        <>
          Already have one?{' '}
          <Link to="/login" className="font-medium text-brand-600 hover:text-brand-700">
            Log in
          </Link>
        </>
      }
    >
      <GoogleButton />
      <SendCodeForm
        submitLabel="Create account"
        onSent={(email, form) => {
          posthog.capture('signup_code_sent')
          setPending({ email, password: String(form.get('password')) })
        }}
      >
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          maxLength={128}
          required
        />
      </SendCodeForm>
    </AuthCard>
  )
}

/** Proves the email with the code (which creates the account), then attaches the chosen password. */
function ConfirmCode({ email, password, onBack }: { email: string; password: string; onBack: () => void }) {
  const goHome = useGoHome()
  const savePassword = useServerFn(setInitialPassword)
  const signedIn = useRef(false)

  return (
    <CodeForm
      email={email}
      submitLabel="Create account"
      onBack={onBack}
      onSubmit={async (otp) => {
        if (!signedIn.current) {
          const { error } = await authClient.signIn.emailOtp({ email, otp })
          if (error) return authErrorMessage(error)
          signedIn.current = true
        }
        try {
          await savePassword({ data: { password } })
        } catch {
          return 'Your account is ready, but your password was not saved. Press the button again to retry.'
        }
        await goHome()
        return null
      }}
    />
  )
}
