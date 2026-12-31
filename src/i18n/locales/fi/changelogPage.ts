import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Muutosloki | ${siteConfig.name}`,
  heading: `mitä uutta ${siteConfig.name}ssä`,
  description: 'Jokainen julkaistu versio sekä Thomasin lyhyt video ja perusteellinen esittely.',
  feedTitle: `${siteConfig.name}n muutosloki`,
  crumb: '/ muutosloki',
  subscribe: 'Tilaa',
  filter: 'Suodata kategorian mukaan',
  empty: 'Ei vielä versioita.',
  draft: 'Luonnos',
  categories: 'Kategoriat',
  shippedIn: 'Julkaistu: {prs}',
  videoFormat: 'Videon muoto',
  videoLong: 'Pitkä video · YouTube',
  videoShort: 'Lyhytvideo · 9:16',
  whatsNew: 'Mitä uutta',
  unread: 'Lukematta',
  latest: `${siteConfig.name}n uusimmat versiot`,
  seeAll: 'Näytä koko muutosloki',
} as const satisfies Translation<typeof en>
