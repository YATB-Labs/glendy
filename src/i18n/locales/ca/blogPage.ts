import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Guies de ${siteConfig.name} per convertir vídeos en carrusels i créixer a Instagram i TikTok, pensades per a qui crea contingut.`,
  siteName: `Blog de ${siteConfig.name}`,
  category: 'Categoria',
  search: 'Cerca articles',
  searchPlaceholder: 'Cerca',
  empty: 'Encara no hi ha cap article',
  noMatches: 'Cap article coincideix amb la cerca. Esborra els filtres per veure’ls tots.',
  minRead: '{minutes} min de lectura',
  ctaHeadline: 'Publica més. Creix més de pressa. Treballa menys.',
  breadcrumb: 'Ruta de navegació',
  breadcrumbBlog: 'blog',
  contents: 'Taula de continguts',
  onThisPage: 'En aquesta pàgina',
  published: 'Publicat: {date}',
  updated: 'Actualitzat: {date}',
  tldr: 'En resum',
  faq: 'Preguntes freqüents',
  related: 'Articles relacionats',
  ratio: 'Relació d’aspecte',
  ratioLandscape: 'Horitzontal',
  ratioSquare: 'Quadrat',
  ratioPortrait: 'Vertical',
  ratioTallest: 'El més alt',
} as const satisfies Translation<typeof en>
