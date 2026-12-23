import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'உதவி தேவையா? <link>{email}</link> என்ற முகவரிக்கு மின்னஞ்சல் அனுப்பவும்',
  founder: 'நிறுவனர் Thomas ஒவ்வொரு கோரிக்கையையும் நேரடியாகக் கையாளுகிறார்.',
  bookCall: 'அழைப்பை முன்பதிவு செய்யவும்',
} as const satisfies Translation<typeof en>
