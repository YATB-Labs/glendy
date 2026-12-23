import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Potrzebujesz pomocy? Napisz na <link>{email}</link>',
  founder: 'Założyciel Thomas osobiście zajmuje się każdą sprawą.',
  bookCall: 'Umów rozmowę',
} as const satisfies Translation<typeof en>
