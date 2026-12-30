import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent, type ReactNode } from 'react'
import { CodeForm, SendCodeForm } from '#/components/auth-forms'
import { newPasswordFrom, NewPasswordFields } from '#/components/password-fields'
import { Button, CARD, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { authClient, authErrorMessage } from '#/lib/auth-client'
import { MAX_PASSWORD_LENGTH } from '#/lib/password'
import { fetchAccountPage, saveChangedPassword, saveFirstPassword } from '#/server/password-functions'

export const Route = createFileRoute('/_app/account')({
  loader: () => fetchAccountPage(),
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('auth.accountTitle') }] }),
  component: AccountPage,
})

function AccountPage() {
  const { hasPassword, mustSignInAgain } = Route.useLoaderData()
  const { t } = useI18n()
  const router = useRouter()
  const [saved, setSaved] = useState(0)

  async function onSaved() {
    await router.invalidate()
    setSaved(saved + 1)
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">{t('auth.accountTitle')}</h1>
      <section className={`mt-6 p-6 sm:p-8 ${CARD}`}>
        <h2 className="text-lg font-semibold">{t(hasPassword ? 'auth.changePassword' : 'auth.setPassword')}</h2>
        <div className="mt-5 max-w-sm space-y-4">
          {/* A new key empties the form once its password is saved. */}
          {hasPassword ? <ChangePassword key={saved} onSaved={onSaved} /> : mustSignInAgain ? <ConfirmIdentity /> : <SetPassword onSaved={onSaved} />}
          <p role="status" className="text-sm font-medium text-brand-700">{saved > 0 && t('auth.passwordChanged')}</p>
        </div>
      </section>
    </main>
  )
}

const ERROR = { rate_limited: 'auth.errorRateLimited', wrong_password: 'auth.errorWrongPassword' } as const satisfies Record<string, PlainKey>

function ChangePassword({ onSaved }: { onSaved: () => Promise<void> }) {
  const { t } = useI18n()
  const router = useRouter()
  const change = useServerFn(saveChangedPassword)

  async function save(newPassword: string, form: FormData) {
    const result = await change({ data: { currentPassword: String(form.get('currentPassword')), newPassword } })
    if (result.ok) await onSaved()
    else if (result.error === 'no_password') await router.invalidate()
    else return t(ERROR[result.error])
    return null
  }

  return (
    <PasswordForm submitLabel={t('auth.changePassword')} save={save}>
      <div className="space-y-2">
        <Field label={t('auth.currentPassword')} name="currentPassword" type="password" autoComplete="current-password" maxLength={MAX_PASSWORD_LENGTH} required />
        <Link to="/forgot-password" className="block text-end text-sm font-medium text-brand-600 hover:text-brand-700">
          {t('auth.forgotPassword')}
        </Link>
      </div>
    </PasswordForm>
  )
}

function SetPassword({ onSaved }: { onSaved: () => Promise<void> }) {
  const { t } = useI18n()
  const router = useRouter()
  const set = useServerFn(saveFirstPassword)

  async function save(newPassword: string) {
    // Refused when the page is out of date: the sign-in is no longer recent, or another tab set a password.
    if ((await set({ data: { newPassword } })).ok) await onSaved()
    else await router.invalidate()
    return null
  }

  return <PasswordForm submitLabel={t('auth.setPassword')} save={save} />
}

/** `save` answers what went wrong, in words, or null. */
function PasswordForm({ submitLabel, save, children }: { submitLabel: string; save: (newPassword: string, form: FormData) => Promise<string | null>; children?: ReactNode }) {
  const { t } = useI18n()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const newPassword = newPasswordFrom(form)
    if (!newPassword) return setError(t('auth.passwordsDiffer'))
    setPending(true)
    setError(null)
    setError(await save(newPassword, form).catch(() => t('common.somethingWrong')))
    setPending(false)
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
      {children}
      <NewPasswordFields />
      <FormError message={error} />
      <Button type="submit" disabled={pending}>{submitLabel}</Button>
    </form>
  )
}

/** Signs in again with an emailed code, which gives this browser a new session. */
function ConfirmIdentity() {
  const { t } = useI18n()
  const router = useRouter()
  const { viewer } = Route.useRouteContext()
  const [sent, setSent] = useState(false)
  if (viewer.status !== 'ready') return null
  const { email } = viewer

  if (!sent) {
    return (
      <>
        <p className="text-sm text-zinc-600">{t('auth.confirmItsYou')}</p>
        <SendCodeForm submitLabel={t('auth.emailCode')} email={email} onSent={() => setSent(true)} />
      </>
    )
  }
  return (
    <CodeForm
      email={email}
      submitLabel={t('common.continue')}
      onSubmit={async (otp) => {
        const { error } = await authClient.signIn.emailOtp({ email, otp })
        if (error) return authErrorMessage(t, error)
        await router.invalidate()
        return null
      }}
    />
  )
}
