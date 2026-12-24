import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blogg',
  pageTitle: `Blogg | ${siteConfig.name}`,
  description: `Guider från ${siteConfig.name} för kreatörer som vill göra om videor till karuseller och växa på Instagram och TikTok.`,
  siteName: `${siteConfig.name}-bloggen`,
  category: 'Kategori',
  search: 'Sök inlägg',
  searchPlaceholder: 'Sök',
  empty: 'Inga inlägg än',
  noMatches: 'Inga inlägg matchar din sökning. Rensa filtren för att se alla inlägg.',
  minRead: '{minutes} min läsning',
  ctaHeadline: 'Publicera mer. Väx snabbare. Jobba mindre.',
  breadcrumb: 'Sökväg',
  breadcrumbBlog: 'blogg',
  contents: 'Innehållsförteckning',
  onThisPage: 'På den här sidan',
  published: 'Publicerat {date}',
  updated: 'Uppdaterat {date}',
  tldr: 'Kort sagt',
  faq: 'Vanliga frågor',
  related: 'Relaterade inlägg',
  ratio: 'Bildförhållande',
  ratioLandscape: 'Liggande',
  ratioSquare: 'Kvadrat',
  ratioPortrait: 'Stående',
  ratioTallest: 'Högsta formatet',
} as const satisfies Translation<typeof en>
