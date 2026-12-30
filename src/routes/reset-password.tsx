// The page a password reset email links to. Its secret comes after the # in the address, which only the browser sees, so the
// page renders there and not on the server.
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { newPasswordFrom, NewPasswordFields } from '#/components/password-fields'
import { AuthCard, Button, buttonClass, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { resetPostHogIdentity } from '#/lib/posthog'
import { checkResetLink, saveResetPassword } from '#/server/password-functions'

export const Route = createFileRoute('/reset-password')({
  ssr: false,
  loader: async ({ location: { hash } }) => ({ token: hash, works: await checkResetLink({ data: { token: hash } }) }),
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('auth.resetTitle') }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: ResetPasswordPage,
})

function ResetPasswordPage() {
  const { token, works } = Route.useLoaderData()
  const { t } = useI18n()
  const [saved, setSaved] = useState(false)

  if (saved) {
    return (
      <AuthCard title={t('auth.passwordSaved')} subtitle={t('auth.passwordSavedEverywhere')}>
        <GlendyMark size={96} mood="happy" className="mx-auto" />
        <Link to="/login" className={`w-full ${buttonClass()}`}>{t('auth.loginTitle')}</Link>
      </AuthCard>
    )
  }
  if (!works) {
    return (
      <AuthCard title={t('auth.linkEndedTitle')} subtitle={t('auth.linkEndedBody')}>
        <GlendyMark size={96} mood="curious" className="mx-auto" />
        <Link to="/forgot-password" className={`w-full ${buttonClass()}`}>{t('auth.newResetLink')}</Link>
      </AuthCard>
    )
  }
  return (
    <AuthCard title={t('auth.choosePassword')}>
      <NewPasswordForm key={token} token={token} onSaved={() => setSaved(true)} />
    </AuthCard>
  )
}

function NewPasswordForm({ token, onSaved }: { token: string; onSaved: () => void }) {
  const { t } = useI18n()
  const router = useRouter()
  const save = useServerFn(saveResetPassword)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const newPassword = newPasswordFrom(new FormData(e.currentTarget))
    if (!newPassword) return setError(t('auth.passwordsDiffer'))
    setPending(true)
    setError(null)
    const result = await save({ data: { token, newPassword } }).catch(() => null)
    if (result?.ok) {
      resetPostHogIdentity()
      return onSaved()
    }
    // The link ended while the page was open: check it again, which says so.
    if (result) return router.invalidate()
    setPending(false)
    setError(t('common.somethingWrong'))
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
      <NewPasswordFields />
      <FormError message={error} />
      <Button type="submit" disabled={pending}>{t('auth.savePassword')}</Button>
    </form>
  )
}
