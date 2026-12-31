import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Zoznam zmien | ${siteConfig.name}`,
  heading: `čo je nové v ${siteConfig.name}`,
  description: 'Každé vydanie s krátkym videom a podrobným sprievodcom od Thomasa.',
  feedTitle: `Zoznam zmien ${siteConfig.name}`,
  crumb: '/ zoznam zmien',
  subscribe: 'Odoberať',
  filter: 'Filtrovať podľa kategórie',
  empty: 'Zatiaľ žiadne vydania.',
  draft: 'Koncept',
  categories: 'Kategórie',
  shippedIn: 'Vydané v {prs}',
  videoFormat: 'Formát videa',
  videoLong: 'Dlhé video · YouTube',
  videoShort: 'Krátke video · 9:16',
  whatsNew: 'Čo je nové',
  unread: 'Neprečítané',
  latest: `Najnovšie vydania ${siteConfig.name}`,
  seeAll: 'Zobraziť celý zoznam zmien',
} as const satisfies Translation<typeof en>
