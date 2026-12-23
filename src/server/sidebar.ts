import { createServerFn } from '@tanstack/react-start'
import { setCookie } from '@tanstack/react-start/server'
import { z } from 'zod'

/** Holds '1' while the app sidebar is collapsed to its icon rail. getAppNav reads it, so the server draws the right width. */
export const SIDEBAR_COOKIE = 'glendy_sidebar_collapsed'

/** Keeps the choice for a year. The server sets the cookie, because Safari drops a script's after a week. */
export const setSidebarCollapsed = createServerFn({ method: 'POST' })
  .validator(z.boolean())
  .handler(({ data }) => {
    setCookie(SIDEBAR_COOKIE, data ? '1' : '0', { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: true, secure: import.meta.env.PROD })
  })
