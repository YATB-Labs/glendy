import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Нужна ви е помощ? Пишете на <link>{email}</link>',
  founder: 'Основателят Thomas лично се занимава с всеки случай.',
  bookCall: 'Запазете час за разговор',
} as const satisfies Translation<typeof en>
