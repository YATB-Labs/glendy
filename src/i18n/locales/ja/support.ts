import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'お困りの際は <link>{email}</link> までメールでご連絡ください',
  founder: '創業者のThomasが、すべてのお問い合わせに直接対応します。',
  bookCall: '通話を予約',
} as const satisfies Translation<typeof en>
