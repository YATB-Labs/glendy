import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Kailangan ng tulong? Mag-email sa <link>{email}</link>',
  founder: 'Si Thomas, ang founder, ang personal na humahawak sa bawat kaso.',
  bookCall: 'Mag-book ng tawag',
} as const satisfies Translation<typeof en>
