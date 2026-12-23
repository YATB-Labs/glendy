import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Besoin d’aide ? Écrivez à <link>{email}</link>',
  founder: 'Thomas, le fondateur, traite personnellement chaque demande.',
  bookCall: 'Réserver un appel',
} as const satisfies Translation<typeof en>
