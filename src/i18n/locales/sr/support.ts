import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Треба вам помоћ? Пишите на <link>{email}</link>',
  founder: 'Оснивач Thomas лично решава сваки случај.',
  bookCall: 'Закажите позив',
} as const satisfies Translation<typeof en>
