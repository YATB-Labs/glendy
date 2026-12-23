import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Brauchst du Hilfe? Schreib an <link>{email}</link>',
  founder: 'Gründer Thomas kümmert sich persönlich um jedes einzelne Anliegen.',
  bookCall: 'Gespräch buchen',
} as const satisfies Translation<typeof en>
