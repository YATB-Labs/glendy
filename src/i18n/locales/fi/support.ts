import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'Tarvitsetko apua? Lähetä sähköpostia: <link>{email}</link>',
  founder: 'Perustaja Thomas hoitaa jokaisen tapauksen henkilökohtaisesti.',
  bookCall: 'Varaa puhelu',
} as const satisfies Translation<typeof en>
