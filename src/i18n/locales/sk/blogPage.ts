import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Návody pre tvorcov, ako meniť videá na karusely a rásť na Instagrame a TikToku. Od ${siteConfig.name}.`,
  siteName: `Blog ${siteConfig.name}`,
  category: 'Kategória',
  search: 'Hľadať v článkoch',
  searchPlaceholder: 'Hľadať',
  empty: 'Zatiaľ žiadne články',
  noMatches: 'Vášmu hľadaniu nezodpovedá žiadny článok. Zrušte filtre a uvidíte všetky.',
  minRead: '{minutes} min čítania',
  ctaHeadline: 'Zverejňujte viac. Rastte rýchlejšie. Pracujte menej.',
  breadcrumb: 'Navigačná cesta',
  breadcrumbBlog: 'blog',
  contents: 'Obsah',
  onThisPage: 'Na tejto stránke',
  published: 'Zverejnené {date}',
  updated: 'Aktualizované {date}',
  tldr: 'V skratke',
  faq: 'Časté otázky',
  related: 'Súvisiace články',
  ratio: 'Pomer strán',
  ratioLandscape: 'Na šírku',
  ratioSquare: 'Štvorcový',
  ratioPortrait: 'Na výšku',
  ratioTallest: 'Najvyšší',
} as const satisfies Translation<typeof en>
