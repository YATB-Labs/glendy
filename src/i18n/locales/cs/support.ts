import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Potřebujete pomoc? Napište na <link>{email}</link>',
  founder: 'Zakladatel Thomas osobně řeší každý případ.',
  bookCall: 'Rezervovat hovor',
} as const satisfies Translation<typeof en>
