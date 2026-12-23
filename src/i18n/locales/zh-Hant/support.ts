import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: '需要協助嗎？請寄信至 <link>{email}</link>',
  founder: '創辦人 Thomas 會親自處理每一個問題。',
  bookCall: '預約通話',
} as const satisfies Translation<typeof en>
