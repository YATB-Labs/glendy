import { createFileRoute, Outlet, useNavigate } from '@tanstack/react-router'
import { GlendyLogo } from '#/components/ui'
import { authClient } from '#/lib/auth-client'
import { guard } from '#/lib/guard'
import { resetPostHogIdentity, usePostHogIdentity } from '#/lib/posthog'

export const Route = createFileRoute('/onboarding')({
  beforeLoad: guard('onboarding'),
  head: () => ({ meta: [{ title: 'Welcome' }] }),
  component: OnboardingLayout,
})

function OnboardingLayout() {
  const { viewer } = Route.useRouteContext()
  usePostHogIdentity(viewer.status === 'needs-onboarding' ? viewer.userId : undefined)
  const navigate = useNavigate()
  return (
    <div className="flex min-h-dvh flex-col items-center px-4 py-10 sm:justify-center">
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
        Not you? Log out
      </button>
    </div>
  )
}
