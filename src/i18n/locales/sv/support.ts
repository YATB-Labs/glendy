import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Behöver du hjälp? Mejla <link>{email}</link>',
  founder: 'Grundaren Thomas tar personligen hand om varje ärende.',
  bookCall: 'Boka ett samtal',
} as const satisfies Translation<typeof en>
