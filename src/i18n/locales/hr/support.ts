import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Trebaš pomoć? Piši na <link>{email}</link>',
  founder: 'Osnivač Thomas osobno rješava svaki slučaj.',
  bookCall: 'Rezerviraj poziv',
} as const satisfies Translation<typeof en>
