import { createFileRoute, Outlet, useNavigate } from '@tanstack/react-router'
import { LanguagePicker } from '#/components/language-picker'
import { GlendyLogo } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { authClient } from '#/lib/auth-client'
import { guard } from '#/lib/guard'
import { resetPostHogIdentity } from '#/lib/posthog'

export const Route = createFileRoute('/onboarding')({
  beforeLoad: guard('onboarding'),
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('onboarding.pageTitle') }] }),
  component: OnboardingLayout,
})

function OnboardingLayout() {
  const navigate = useNavigate()
  const { t } = useI18n()
  return (
    <div className="flex min-h-dvh flex-col items-center px-4 pt-20 pb-10 sm:justify-center sm:pt-10">
      <div className="mb-8">
        <GlendyLogo />
      </div>
      <Outlet />
      <button
        type="button"
        onClick={async () => {
          await authClient.signOut({ fetchOptions: { onSuccess: resetPostHogIdentity } })
          await navigate({ to: '/' })
        }}
        className="mt-6 text-sm text-zinc-500 hover:text-zinc-900"
      >
        {t('onboarding.notYou')}
      </button>
      <div className="absolute end-4 top-4">
        <LanguagePicker />
      </div>
    </div>
  )
}
