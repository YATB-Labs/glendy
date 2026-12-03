import { Outlet, createFileRoute, redirect } from '@tanstack/react-router'
import { SIGN_IN_OPEN } from '#/lib/access'
import { guard } from '#/lib/guard'
import { getPublicConfig } from '#/server/viewer'

export const Route = createFileRoute('/_guest')({
  beforeLoad: () => {
    if (!SIGN_IN_OPEN) throw redirect({ to: '/' })
    return guard('guest-only')()
  },
  loader: () => getPublicConfig(),
  staleTime: Infinity,
  component: Outlet,
})
