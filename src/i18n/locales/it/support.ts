import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Hai bisogno di aiuto? Scrivi a <link>{email}</link>',
  founder: 'Thomas, il fondatore, segue personalmente ogni singolo caso.',
  bookCall: 'Prenota una chiamata',
} as const satisfies Translation<typeof en>
