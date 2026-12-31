import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Yangilanishlar | ${siteConfig.name}`,
  heading: `${siteConfig.name} ilovasidagi yangiliklar`,
  description: 'Har bir yangilanish: qisqa video va Thomas tayyorlagan toʻliq sharh bilan.',
  feedTitle: `${siteConfig.name} yangilanishlari`,
  crumb: '/ yangilanishlar',
  subscribe: 'Obuna boʻlish',
  filter: 'Turkum boʻyicha saralash',
  empty: 'Hali yangilanish yoʻq.',
  draft: 'Qoralama',
  categories: 'Turkumlar',
  shippedIn: 'Chiqarilgan: {prs}',
  videoFormat: 'Video formati',
  videoLong: 'Uzun · YouTube',
  videoShort: 'Qisqa · 9:16',
  whatsNew: 'Yangiliklar',
  unread: 'Oʻqilmagan',
  latest: `${siteConfig.name} ilovasidagi soʻnggi yangilanishlar`,
  seeAll: 'Barcha yangilanishlarni koʻrish',
} as const satisfies Translation<typeof en>
