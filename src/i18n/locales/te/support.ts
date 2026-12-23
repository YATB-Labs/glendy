import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'సహాయం కావాలా? <link>{email}</link> కు ఇమెయిల్ చేయండి',
  founder: 'వ్యవస్థాపకుడు Thomas ప్రతి కేసును స్వయంగా చూసుకుంటారు.',
  bookCall: 'కాల్ బుక్ చేయండి',
} as const satisfies Translation<typeof en>
