import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Nyheder | ${siteConfig.name}`,
  heading: `nyt i ${siteConfig.name}`,
  description: 'Hver opdatering med en kort video og en fuld gennemgang fra Thomas.',
  feedTitle: `Nyheder fra ${siteConfig.name}`,
  crumb: '/ nyheder',
  subscribe: 'Abonner',
  filter: 'Filtrer efter kategori',
  empty: 'Ingen opdateringer endnu.',
  draft: 'Udkast',
  categories: 'Kategorier',
  shippedIn: 'Udgivet i {prs}',
  videoFormat: 'Videoformat',
  videoLong: 'Lang · YouTube',
  videoShort: 'Kort · 9:16',
  whatsNew: 'Nyheder',
  unread: 'Ulæst',
  latest: `Seneste opdateringer i ${siteConfig.name}`,
  seeAll: 'Se alle nyheder',
} as const satisfies Translation<typeof en>
