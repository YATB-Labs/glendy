import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Gidsen van ${siteConfig.name} voor creators over video’s omzetten in carrousels en groeien op Instagram en TikTok.`,
  siteName: `${siteConfig.name}-blog`,
  category: 'Categorie',
  search: 'Artikelen zoeken',
  searchPlaceholder: 'Zoeken',
  empty: 'Nog geen artikelen',
  noMatches: 'Geen artikelen gevonden voor je zoekopdracht. Wis de filters om alle artikelen te zien.',
  minRead: '{minutes} min leestijd',
  ctaHeadline: 'Meer posten. Sneller groeien. Minder werk.',
  breadcrumb: 'Kruimelpad',
  breadcrumbBlog: 'blog',
  contents: 'Inhoudsopgave',
  onThisPage: 'Op deze pagina',
  published: 'Gepubliceerd op {date}',
  updated: 'Bijgewerkt op {date}',
  tldr: 'In het kort',
  faq: 'Veelgestelde vragen',
  related: 'Gerelateerde artikelen',
  ratio: 'Beeldverhouding',
  ratioLandscape: 'Liggend',
  ratioSquare: 'Vierkant',
  ratioPortrait: 'Staand',
  ratioTallest: 'Hoogste formaat',
} as const satisfies Translation<typeof en>
