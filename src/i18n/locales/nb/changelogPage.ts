import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Endringslogg | ${siteConfig.name}`,
  heading: `nytt i ${siteConfig.name}`,
  description: 'Hver lansering, med en kort video og en full gjennomgang fra Thomas.',
  feedTitle: `Endringslogg for ${siteConfig.name}`,
  crumb: '/ endringslogg',
  subscribe: 'Abonner',
  filter: 'Filtrer etter kategori',
  empty: 'Ingen lanseringer ennå.',
  draft: 'Utkast',
  categories: 'Kategorier',
  shippedIn: 'Lansert i {prs}',
  videoFormat: 'Videoformat',
  videoLong: 'Langt format · YouTube',
  videoShort: 'Kort format · 9:16',
  whatsNew: 'Nyheter',
  unread: 'Ulest',
  latest: `Siste lanseringer i ${siteConfig.name}`,
  seeAll: 'Se hele endringsloggen',
} as const satisfies Translation<typeof en>
