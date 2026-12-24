import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Anleitungen von ${siteConfig.name} für Creator: Videos in Karussells verwandeln und auf Instagram und TikTok wachsen.`,
  siteName: `${siteConfig.name}-Blog`,
  category: 'Kategorie',
  search: 'Artikel durchsuchen',
  searchPlaceholder: 'Suchen',
  empty: 'Noch keine Artikel',
  noMatches: 'Kein Artikel passt zu deiner Suche. Setz die Filter zurück, um alle Artikel zu sehen.',
  minRead: '{minutes} Min. Lesezeit',
  ctaHeadline: 'Mehr posten. Schneller wachsen. Weniger arbeiten.',
  breadcrumb: 'Navigationspfad',
  breadcrumbBlog: 'Blog',
  contents: 'Inhaltsverzeichnis',
  onThisPage: 'Auf dieser Seite',
  published: 'Veröffentlicht am {date}',
  updated: 'Aktualisiert am {date}',
  tldr: 'Kurz gesagt',
  faq: 'Häufige Fragen',
  related: 'Ähnliche Artikel',
  ratio: 'Seitenverhältnis',
  ratioLandscape: 'Querformat',
  ratioSquare: 'Quadrat',
  ratioPortrait: 'Hochformat',
  ratioTallest: 'Höchstes Format',
} as const satisfies Translation<typeof en>
