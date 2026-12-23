import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Yardıma mı ihtiyacın var? <link>{email}</link> adresine yaz',
  founder: 'Kurucu Thomas her talebi bizzat ele alıyor.',
  bookCall: 'Görüşme ayarla',
} as const satisfies Translation<typeof en>
