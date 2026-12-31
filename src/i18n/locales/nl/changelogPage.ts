import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Changelog | ${siteConfig.name}`,
  heading: `wat is er nieuw in ${siteConfig.name}`,
  description: 'Elke release, met een korte video en een volledige uitleg van Thomas.',
  feedTitle: `Changelog van ${siteConfig.name}`,
  crumb: '/ changelog',
  subscribe: 'Abonneren',
  filter: 'Filteren op categorie',
  empty: 'Nog geen releases.',
  draft: 'Concept',
  categories: 'Categorieën',
  shippedIn: 'Uitgebracht in {prs}',
  videoFormat: 'Videoformaat',
  videoLong: 'Lange video · YouTube',
  videoShort: 'Korte video · 9:16',
  whatsNew: 'Wat is er nieuw',
  unread: 'Ongelezen',
  latest: `Nieuwste releases van ${siteConfig.name}`,
  seeAll: 'Volledige changelog bekijken',
} as const satisfies Translation<typeof en>
