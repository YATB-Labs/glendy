import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'मदद चाहिए? <link>{email}</link> पर ईमेल करें',
  founder: 'संस्थापक Thomas हर मामले को खुद देखते हैं।',
  bookCall: 'कॉल बुक करें',
} as const satisfies Translation<typeof en>
