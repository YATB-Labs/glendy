import { Outlet, createFileRoute, redirect } from '@tanstack/react-router'
import { LanguagePicker } from '#/components/language-picker'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { guard } from '#/lib/guard'
import { getPublicConfig } from '#/server/viewer'

export const Route = createFileRoute('/_guest')({
  beforeLoad: () => {
    if (!FEATURE_FLAGS.signIn) throw redirect({ to: '/' })
    return guard('guest-only')()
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
