import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Lista zmian | ${siteConfig.name}`,
  heading: `co nowego w ${siteConfig.name}`,
  description: 'Każda nowa wersja z krótkim filmem i pełnym omówieniem od Thomasa.',
  feedTitle: `Lista zmian ${siteConfig.name}`,
  crumb: '/ lista zmian',
  subscribe: 'Subskrybuj',
  filter: 'Filtruj według kategorii',
  empty: 'Nie ma jeszcze żadnych wersji.',
  draft: 'Szkic',
  categories: 'Kategorie',
  shippedIn: 'Wydano w {prs}',
  videoFormat: 'Format filmu',
  videoLong: 'Długi film · YouTube',
  videoShort: 'Krótki film · 9:16',
  whatsNew: 'Co nowego',
  unread: 'Nieprzeczytane',
  latest: `Najnowsze zmiany w ${siteConfig.name}`,
  seeAll: 'Zobacz pełną listę zmian',
} as const satisfies Translation<typeof en>
