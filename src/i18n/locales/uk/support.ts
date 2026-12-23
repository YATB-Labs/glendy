import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Потрібна допомога? Напишіть на <link>{email}</link>',
  founder: 'Засновник Томас особисто займається кожним зверненням.',
  bookCall: 'Записатися на дзвінок',
} as const satisfies Translation<typeof en>
