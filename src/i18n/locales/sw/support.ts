import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Unahitaji msaada? Tuma barua pepe kwa <link>{email}</link>',
  founder: 'Thomas, mwanzilishi, hushughulikia kila suala yeye mwenyewe.',
  bookCall: 'Weka miadi ya simu',
} as const satisfies Translation<typeof en>
