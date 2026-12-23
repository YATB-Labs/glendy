import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Perlukan bantuan? Hantar e-mel kepada <link>{email}</link>',
  founder: 'Thomas, pengasasnya, mengendalikan sendiri setiap kes.',
  bookCall: 'Tempah panggilan',
} as const satisfies Translation<typeof en>
