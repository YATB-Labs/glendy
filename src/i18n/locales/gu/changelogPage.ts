import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `ચેન્જલૉગ | ${siteConfig.name}`,
  heading: `${siteConfig.name}માં નવું શું છે`,
  description: 'દરેક રિલીઝ, ટૂંકા વીડિયો અને Thomas તરફથી સંપૂર્ણ વૉકથ્રૂ સાથે.',
  feedTitle: `${siteConfig.name} ચેન્જલૉગ`,
  crumb: '/ ચેન્જલૉગ',
  subscribe: 'સબ્સ્ક્રાઇબ કરો',
  filter: 'કૅટેગરી પ્રમાણે ફિલ્ટર કરો',
  empty: 'હજી કોઈ રિલીઝ નથી.',
  draft: 'ડ્રાફ્ટ',
  categories: 'કૅટેગરી',
  shippedIn: '{prs}માં રિલીઝ થયું',
  videoFormat: 'વીડિયો ફૉર્મેટ',
  videoLong: 'લાંબો વીડિયો · YouTube',
  videoShort: 'ટૂંકો વીડિયો · 9:16',
  whatsNew: 'નવું શું છે',
  unread: 'વાંચ્યું નથી',
  latest: `${siteConfig.name}ની તાજેતરની રિલીઝ`,
  seeAll: 'આખો ચેન્જલૉગ જુઓ',
} as const satisfies Translation<typeof en>
