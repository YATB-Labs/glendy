import { Outlet, createFileRoute } from '@tanstack/react-router'
import { guard } from '#/lib/guard'
import { getPublicConfig } from '#/server/viewer'

export const Route = createFileRoute('/_guest')({
  beforeLoad: guard('guest-only'),
  loader: () => getPublicConfig(),
  staleTime: Infinity,
  component: Outlet,
})
