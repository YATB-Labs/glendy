import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Changelog | ${siteConfig.name}`,
  heading: `ano ang bago sa ${siteConfig.name}`,
  description: 'Bawat release, may maikling video at kumpletong walkthrough mula kay Thomas.',
  feedTitle: `Changelog ng ${siteConfig.name}`,
  crumb: '/ changelog',
  subscribe: 'Mag-subscribe',
  filter: 'I-filter ayon sa kategorya',
  empty: 'Wala pang release.',
  draft: 'Draft',
  categories: 'Mga kategorya',
  shippedIn: 'Inilabas sa {prs}',
  videoFormat: 'Format ng video',
  videoLong: 'Mahaba · YouTube',
  videoShort: 'Maikli · 9:16',
  whatsNew: 'Ano ang bago',
  unread: 'Hindi pa nababasa',
  latest: `Mga pinakabagong release sa ${siteConfig.name}`,
  seeAll: 'Tingnan ang buong changelog',
} as const satisfies Translation<typeof en>
