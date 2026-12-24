import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Návody pro tvůrce od ${siteConfig.name}: jak měnit videa v karusely a růst na Instagramu a TikToku.`,
  siteName: `Blog ${siteConfig.name}`,
  category: 'Kategorie',
  search: 'Hledat články',
  searchPlaceholder: 'Hledat',
  empty: 'Zatím žádné články',
  noMatches: 'Hledání neodpovídá žádný článek. Zrušte filtry a zobrazí se všechny.',
  minRead: '{minutes} min čtení',
  ctaHeadline: 'Víc příspěvků. Rychlejší růst. Méně práce.',
  breadcrumb: 'Drobečková navigace',
  breadcrumbBlog: 'blog',
  contents: 'Obsah',
  onThisPage: 'Na této stránce',
  published: 'Vydáno {date}',
  updated: 'Aktualizováno {date}',
  tldr: 'Stručně',
  faq: 'Časté dotazy',
  related: 'Související články',
  ratio: 'Poměr stran',
  ratioLandscape: 'Na šířku',
  ratioSquare: 'Čtverec',
  ratioPortrait: 'Na výšku',
  ratioTallest: 'Nejvyšší',
} as const satisfies Translation<typeof en>
