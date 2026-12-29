import { redirect } from '@tanstack/react-router'
import { getViewer } from '#/server/viewer'
import { redirectFor, type Area } from './access'
import { isServerRedirectPath } from './oauth-redirect'

/** `beforeLoad` for a route area: redirects viewers who don't belong (to `next` if given, else their home), else exposes `viewer` on context. */
export function guard(area: Area, next: string | null = null) {
  return async () => {
    const viewer = await getViewer()
    const to = redirectFor(viewer.status, area)
    if (to) throw next ? redirect({ href: next, reloadDocument: isServerRedirectPath(next) }) : redirect({ to })
    return { viewer }
  }
}
