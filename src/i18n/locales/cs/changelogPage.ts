import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Přehled změn | ${siteConfig.name}`,
  heading: `co je nového v ${siteConfig.name}`,
  description: 'Každá nová verze s krátkým videem a podrobným průvodcem od Thomase.',
  feedTitle: `Přehled změn ${siteConfig.name}`,
  crumb: '/ přehled změn',
  subscribe: 'Odebírat',
  filter: 'Filtrovat podle kategorie',
  empty: 'Zatím žádné novinky.',
  draft: 'Koncept',
  categories: 'Kategorie',
  shippedIn: 'Vydáno v {prs}',
  videoFormat: 'Formát videa',
  videoLong: 'Dlouhé · YouTube',
  videoShort: 'Krátké · 9:16',
  whatsNew: 'Co je nového',
  unread: 'Nepřečtené',
  latest: `Nejnovější změny v ${siteConfig.name}`,
  seeAll: 'Zobrazit celý přehled změn',
} as const satisfies Translation<typeof en>
