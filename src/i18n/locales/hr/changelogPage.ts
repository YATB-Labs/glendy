import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Novosti | ${siteConfig.name}`,
  heading: `što je novo u aplikaciji ${siteConfig.name}`,
  description: 'Svako izdanje, uz kratak videozapis i cjelovit pregled koji vodi Thomas.',
  feedTitle: `Novosti u aplikaciji ${siteConfig.name}`,
  crumb: '/ novosti',
  subscribe: 'Pretplati se',
  filter: 'Filtriraj po kategoriji',
  empty: 'Još nema izdanja.',
  draft: 'Skica',
  categories: 'Kategorije',
  shippedIn: 'Objavljeno u {prs}',
  videoFormat: 'Format videozapisa',
  videoLong: 'Dugi format · YouTube',
  videoShort: 'Kratki format · 9:16',
  whatsNew: 'Što je novo',
  unread: 'Nepročitano',
  latest: `Najnovija izdanja aplikacije ${siteConfig.name}`,
  seeAll: 'Pogledaj sve novosti',
} as const satisfies Translation<typeof en>
