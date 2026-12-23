import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Hulp nodig? Mail naar <link>{email}</link>',
  founder: 'Thomas, de oprichter, behandelt elke vraag persoonlijk.',
  bookCall: 'Gesprek inplannen',
} as const satisfies Translation<typeof en>
