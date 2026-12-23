import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'צריכים עזרה? כתבו אל <link>{email}</link>',
  founder: 'המייסד, Thomas, מטפל אישית בכל פנייה.',
  bookCall: 'קביעת שיחה',
} as const satisfies Translation<typeof en>
