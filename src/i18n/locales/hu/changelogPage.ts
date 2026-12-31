import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Újdonságok | ${siteConfig.name}`,
  heading: `a ${siteConfig.name} újdonságai`,
  description: 'Minden kiadás egy rövid videóval és Thomas részletes bemutatójával.',
  feedTitle: `A ${siteConfig.name} újdonságai`,
  crumb: '/ újdonságok',
  subscribe: 'Feliratkozás',
  filter: 'Szűrés kategória szerint',
  empty: 'Még nincsenek kiadások.',
  draft: 'Piszkozat',
  categories: 'Kategóriák',
  shippedIn: 'Megjelent itt: {prs}',
  videoFormat: 'Videóformátum',
  videoLong: 'Hosszú videó · YouTube',
  videoShort: 'Rövid videó · 9:16',
  whatsNew: 'Újdonságok',
  unread: 'Olvasatlan',
  latest: `A ${siteConfig.name} legújabb kiadásai`,
  seeAll: 'Az összes újdonság',
} as const satisfies Translation<typeof en>
