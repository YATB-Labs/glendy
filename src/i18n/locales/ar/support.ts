import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'هل تحتاج إلى مساعدة؟ راسلنا على <link>{email}</link>',
  founder: 'يتولى المؤسس Thomas كل حالة بنفسه.',
  bookCall: 'احجز مكالمة',
} as const satisfies Translation<typeof en>
