import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Segítségre van szükséged? Írj ide: <link>{email}</link>',
  founder: 'Thomas, az alapító személyesen foglalkozik minden egyes üggyel.',
  bookCall: 'Hívás foglalása',
} as const satisfies Translation<typeof en>
