import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Changelog | ${siteConfig.name}`,
  heading: `Neu in ${siteConfig.name}`,
  description: 'Jede neue Version mit einem kurzen Video und einer ausführlichen Vorführung von Thomas.',
  feedTitle: `${siteConfig.name}-Changelog`,
  crumb: '/ Changelog',
  subscribe: 'Abonnieren',
  filter: 'Nach Kategorie filtern',
  empty: 'Noch keine Neuerungen.',
  draft: 'Entwurf',
  categories: 'Kategorien',
  shippedIn: 'Veröffentlicht in {prs}',
  videoFormat: 'Videoformat',
  videoLong: 'Langform · YouTube',
  videoShort: 'Kurzform · 9:16',
  whatsNew: 'Neuigkeiten',
  unread: 'Ungelesen',
  latest: `Die neuesten Änderungen in ${siteConfig.name}`,
  seeAll: 'Ganzes Changelog ansehen',
} as const satisfies Translation<typeof en>
