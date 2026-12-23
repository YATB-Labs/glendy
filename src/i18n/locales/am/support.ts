import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'እገዛ ይፈልጋሉ? ወደ <link>{email}</link> ኢሜይል ይላኩ',
  founder: 'መሥራቹ Thomas እያንዳንዱን ጉዳይ በግል ይከታተላል።',
  bookCall: 'የጥሪ ቀጠሮ ይያዙ',
} as const satisfies Translation<typeof en>
