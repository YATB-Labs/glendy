import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'সাহায্য দরকার? <link>{email}</link> ঠিকানায় ইমেইল করুন',
  founder: 'প্রতিষ্ঠাতা Thomas নিজে প্রতিটি বিষয় দেখেন।',
  bookCall: 'কল বুক করুন',
} as const satisfies Translation<typeof en>
