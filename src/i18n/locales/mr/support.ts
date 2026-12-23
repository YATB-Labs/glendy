import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'मदत हवी आहे? <link>{email}</link> वर ईमेल करा',
  founder: 'संस्थापक Thomas प्रत्येक प्रकरण स्वतः हाताळतात.',
  bookCall: 'कॉल बुक करा',
} as const satisfies Translation<typeof en>
