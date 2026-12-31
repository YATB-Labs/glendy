import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Novità | ${siteConfig.name}`,
  heading: `le novità di ${siteConfig.name}`,
  description: 'Ogni versione, con un breve video e una guida completa di Thomas.',
  feedTitle: `Novità di ${siteConfig.name}`,
  crumb: '/ novità',
  subscribe: 'Iscriviti',
  filter: 'Filtra per categoria',
  empty: 'Ancora nessuna versione.',
  draft: 'Bozza',
  categories: 'Categorie',
  shippedIn: 'Rilasciato con {prs}',
  videoFormat: 'Formato del video',
  videoLong: 'Video lungo · YouTube',
  videoShort: 'Video breve · 9:16',
  whatsNew: 'Novità',
  unread: 'Da leggere',
  latest: `Ultime versioni di ${siteConfig.name}`,
  seeAll: 'Vedi tutte le novità',
} as const satisfies Translation<typeof en>
