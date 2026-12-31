import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Orodha ya mabadiliko | ${siteConfig.name}`,
  heading: `mapya katika ${siteConfig.name}`,
  description: 'Kila toleo, pamoja na video fupi na maelezo kamili kutoka kwa Thomas.',
  feedTitle: `Orodha ya mabadiliko ya ${siteConfig.name}`,
  crumb: '/ mabadiliko',
  subscribe: 'Jisajili',
  filter: 'Chuja kwa aina',
  empty: 'Bado hakuna matoleo.',
  draft: 'Rasimu',
  categories: 'Aina',
  shippedIn: 'Imetolewa katika {prs}',
  videoFormat: 'Muundo wa video',
  videoLong: 'Video ndefu · YouTube',
  videoShort: 'Video fupi · 9:16',
  whatsNew: 'Mapya',
  unread: 'Haijasomwa',
  latest: `Matoleo mapya zaidi ya ${siteConfig.name}`,
  seeAll: 'Angalia mabadiliko yote',
} as const satisfies Translation<typeof en>
