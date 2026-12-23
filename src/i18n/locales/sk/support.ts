import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Potrebujete pomoc? Napíšte na <link>{email}</link>',
  founder: 'Zakladateľ Thomas osobne rieši každý prípad.',
  bookCall: 'Rezervovať hovor',
} as const satisfies Translation<typeof en>
