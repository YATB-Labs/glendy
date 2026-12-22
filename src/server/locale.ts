import { createServerFn } from '@tanstack/react-start'
import { setCookie } from '@tanstack/react-start/server'
import { z } from 'zod'
import { LOCALE_CODES, LOCALE_COOKIE } from '#/i18n/config'

/** Keeps the visitor's language for a year. The server sets the cookie, because Safari drops a script's after a week. */
export const setLocale = createServerFn({ method: 'POST' })
  .validator(z.enum(LOCALE_CODES))
  .handler(({ data }) => {
    setCookie(LOCALE_COOKIE, data, { path: '/', maxAge: 60 * 60 * 24 * 365, sameSite: 'lax', httpOnly: true, secure: import.meta.env.PROD })
  })
