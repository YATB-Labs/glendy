import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Yordam kerakmi? <link>{email}</link> manziliga yozing',
  founder: 'Asoschi Thomas har bir murojaat bilan shaxsan shugʻullanadi.',
  bookCall: 'Qoʻngʻiroq vaqtini band qilish',
} as const satisfies Translation<typeof en>
