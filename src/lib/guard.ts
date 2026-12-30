import { redirect } from '@tanstack/react-router'
import { getViewer } from '#/server/viewer'
import { redirectFor, type Area } from './access'
import { isServerRedirectPath, safeNextPath } from './oauth-redirect'

/** `beforeLoad` for a route area: redirects viewers who don't belong (to `next` if given, else their home), else exposes `viewer` on context. Someone signed out comes back to the page they opened after they log in, where `safeNextPath` allows it. */
export function guard(area: Area, next: string | null = null) {
  return async (opened?: { location: { href: string } }) => {
    const viewer = await getViewer()
    const to = redirectFor(viewer.status, area)
    if (to === '/login') throw redirect({ to, search: { next: safeNextPath(opened?.location.href) ?? undefined } })
    if (to) throw next ? redirect({ href: next, reloadDocument: isServerRedirectPath(next) }) : redirect({ to })
    return { viewer }
  }
}
