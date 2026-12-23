import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Нужна помощь? Напишите на <link>{email}</link>',
  founder: 'Основатель Томас лично занимается каждым обращением.',
  bookCall: 'Записаться на звонок',
} as const satisfies Translation<typeof en>
