import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Ai nevoie de ajutor? Scrie la <link>{email}</link>',
  founder: 'Thomas, fondatorul, se ocupă personal de fiecare caz.',
  bookCall: 'Programează un apel',
} as const satisfies Translation<typeof en>
