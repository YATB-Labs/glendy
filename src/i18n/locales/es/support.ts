import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: '¿Necesitas ayuda? Escribe a <link>{email}</link>',
  founder: 'Thomas, el fundador, atiende personalmente cada caso.',
  bookCall: 'Reservar una llamada',
} as const satisfies Translation<typeof en>
