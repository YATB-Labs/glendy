import { siteConfig } from './site'

const formatter = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })

/** Formats a YYYY-MM-DD date, in UTC so server and browser render the same text. */
export const formatBlogDate = (date: string) => formatter.format(new Date(date))

export const blogUrl = (path = '') => `${siteConfig.url}/blog${path}`
