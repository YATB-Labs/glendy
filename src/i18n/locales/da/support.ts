import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Brug for hjælp? Skriv til <link>{email}</link>',
  founder: 'Stifteren Thomas tager sig personligt af hver eneste henvendelse.',
  bookCall: 'Book et opkald',
} as const satisfies Translation<typeof en>
