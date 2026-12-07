import { Outlet, createFileRoute, redirect } from '@tanstack/react-router'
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
  component: Outlet,
})
