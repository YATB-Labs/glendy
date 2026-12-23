import { siteConfig } from './site'

/** Formats a YYYY-MM-DD date, in UTC so server and browser render the same text. */
export const formatBlogDate = (date: string, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(date))

export const blogUrl = (path = '') => `${siteConfig.url}/blog${path}`
