import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Butuh bantuan? Kirim email ke <link>{email}</link>',
  founder: 'Thomas, sang pendiri, menangani sendiri setiap kasus.',
  bookCall: 'Jadwalkan panggilan',
} as const satisfies Translation<typeof en>
