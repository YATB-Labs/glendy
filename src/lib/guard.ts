import { redirect } from '@tanstack/react-router'
import { getViewer } from '#/server/viewer'
import { redirectFor, type Area } from './access'

/** `beforeLoad` for a route area: redirects viewers who don't belong, else exposes `viewer` on context. */
export function guard(area: Area) {
  return async () => {
    const viewer = await getViewer()
    const to = redirectFor(viewer.status, area)
    if (to) throw redirect({ to })
    return { viewer }
  }
}
