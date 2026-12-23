import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'મદદ જોઈએ છે? <link>{email}</link> પર ઇમેઇલ કરો',
  founder: 'સ્થાપક Thomas દરેક કેસ જાતે સંભાળે છે.',
  bookCall: 'કૉલ બુક કરો',
} as const satisfies Translation<typeof en>
