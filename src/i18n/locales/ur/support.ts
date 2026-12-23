import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'مدد چاہیے؟ <link>{email}</link> پر ای میل کریں',
  founder: 'بانی Thomas ہر معاملہ خود دیکھتے ہیں۔',
  bookCall: 'کال بک کریں',
} as const satisfies Translation<typeof en>
