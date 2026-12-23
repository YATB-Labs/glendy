import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Trenger du hjelp? Send e-post til <link>{email}</link>',
  founder: 'Grunnleggeren Thomas tar seg personlig av hver eneste sak.',
  bookCall: 'Bestill en samtale',
} as const satisfies Translation<typeof en>
