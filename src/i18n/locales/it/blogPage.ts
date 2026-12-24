import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Le guide di ${siteConfig.name} per i creator: come trasformare i video in caroselli e crescere su Instagram e TikTok.`,
  siteName: `Blog di ${siteConfig.name}`,
  category: 'Categoria',
  search: 'Cerca articoli',
  searchPlaceholder: 'Cerca',
  empty: 'Ancora nessun articolo',
  noMatches: 'Nessun articolo corrisponde alla ricerca. Rimuovi i filtri per vedere tutti gli articoli.',
  minRead: '{minutes} min di lettura',
  ctaHeadline: 'Pubblica di più. Cresci più in fretta. Lavora meno.',
  breadcrumb: 'Percorso di navigazione',
  breadcrumbBlog: 'blog',
  contents: 'Indice',
  onThisPage: 'In questa pagina',
  published: 'Pubblicazione: {date}',
  updated: 'Aggiornamento: {date}',
  tldr: 'In breve',
  faq: 'FAQ',
  related: 'Articoli correlati',
  ratio: 'Proporzioni',
  ratioLandscape: 'Orizzontale',
  ratioSquare: 'Quadrato',
  ratioPortrait: 'Verticale',
  ratioTallest: 'Il più alto',
} as const satisfies Translation<typeof en>
