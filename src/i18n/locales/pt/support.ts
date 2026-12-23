import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Precisa de ajuda? Escreva para <link>{email}</link>',
  founder: 'Thomas, o fundador, cuida pessoalmente de cada caso.',
  bookCall: 'Agendar uma chamada',
} as const satisfies Translation<typeof en>
