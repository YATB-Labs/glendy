import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Novetats | ${siteConfig.name}`,
  heading: `què hi ha de nou a ${siteConfig.name}`,
  description: 'Totes les versions, amb un vídeo curt i una explicació completa de Thomas.',
  feedTitle: `Novetats de ${siteConfig.name}`,
  crumb: '/ novetats',
  subscribe: 'Subscriu-t’hi',
  filter: 'Filtra per categoria',
  empty: 'Encara no hi ha cap versió.',
  draft: 'Esborrany',
  categories: 'Categories',
  shippedIn: 'Publicat a {prs}',
  videoFormat: 'Format del vídeo',
  videoLong: 'Format llarg · YouTube',
  videoShort: 'Format curt · 9:16',
  whatsNew: 'Novetats',
  unread: 'Sense llegir',
  latest: `Últimes novetats de ${siteConfig.name}`,
  seeAll: 'Mostra totes les novetats',
} as const satisfies Translation<typeof en>
