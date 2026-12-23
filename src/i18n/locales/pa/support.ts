import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'ਮਦਦ ਚਾਹੀਦੀ ਹੈ? <link>{email}</link> ’ਤੇ ਈਮੇਲ ਕਰੋ',
  founder: 'ਸੰਸਥਾਪਕ Thomas ਹਰ ਮਾਮਲੇ ਨੂੰ ਖੁਦ ਦੇਖਦੇ ਹਨ।',
  bookCall: 'ਕਾਲ ਬੁੱਕ ਕਰੋ',
} as const satisfies Translation<typeof en>
