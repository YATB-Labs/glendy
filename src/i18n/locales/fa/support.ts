import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'کمک لازم دارید؟ به <link>{email}</link> ایمیل بزنید',
  founder: 'بنیان‌گذار، Thomas، شخصاً به تک‌تک موارد رسیدگی می‌کند.',
  bookCall: 'رزرو تماس',
} as const satisfies Translation<typeof en>
