import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Ändringslogg | ${siteConfig.name}`,
  heading: `nyheter i ${siteConfig.name}`,
  description: 'Alla versioner, med en kort video och en fullständig genomgång från Thomas.',
  feedTitle: `Ändringslogg för ${siteConfig.name}`,
  crumb: '/ ändringslogg',
  subscribe: 'Prenumerera',
  filter: 'Filtrera efter kategori',
  empty: 'Inga versioner än.',
  draft: 'Utkast',
  categories: 'Kategorier',
  shippedIn: 'Lanserades i {prs}',
  videoFormat: 'Videoformat',
  videoLong: 'Långt format · YouTube',
  videoShort: 'Kort format · 9:16',
  whatsNew: 'Nyheter',
  unread: 'Oläst',
  latest: `Senaste versionerna av ${siteConfig.name}`,
  seeAll: 'Visa hela ändringsloggen',
} as const satisfies Translation<typeof en>
