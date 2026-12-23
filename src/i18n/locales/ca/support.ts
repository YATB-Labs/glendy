import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Necessites ajuda? Escriu a <link>{email}</link>',
  founder: 'Thomas, el fundador, s’ocupa personalment de cada cas.',
  bookCall: 'Reserva una trucada',
} as const satisfies Translation<typeof en>
