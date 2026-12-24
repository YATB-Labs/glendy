import { Outlet, createFileRoute, redirect } from '@tanstack/react-router'
import { LanguagePicker } from '#/components/language-picker'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { guard } from '#/lib/guard'
import { safeNextPath } from '#/lib/oauth-redirect'
import { getPublicConfig } from '#/server/viewer'

export const Route = createFileRoute('/_guest')({
  beforeLoad: ({ location }) => {
    if (!FEATURE_FLAGS.signIn) throw redirect({ to: '/' })
    // Someone already signed in still goes on to the consent page that sent them here.
    return guard('guest-only', safeNextPath((location.search as { next?: unknown }).next))()
  },
  loader: () => getPublicConfig(),
  staleTime: Infinity,
  component: GuestLayout,
})

function GuestLayout() {
  return (
    <>
      <Outlet />
      <div className="absolute end-4 top-4">
        <LanguagePicker />
      </div>
    </>
  )
}
