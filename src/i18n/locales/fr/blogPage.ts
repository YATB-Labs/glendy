import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Les guides de ${siteConfig.name} pour transformer vos vidéos en carrousels et développer votre audience sur Instagram et TikTok.`,
  siteName: `Blog de ${siteConfig.name}`,
  category: 'Catégorie',
  search: 'Rechercher des articles',
  searchPlaceholder: 'Rechercher',
  empty: 'Aucun article pour le moment',
  noMatches: 'Aucun article ne correspond à votre recherche. Effacez les filtres pour voir tous les articles.',
  minRead: '{minutes} min de lecture',
  ctaHeadline: 'Publiez plus. Progressez plus vite. Travaillez moins.',
  breadcrumb: 'Fil d’Ariane',
  breadcrumbBlog: 'blog',
  contents: 'Table des matières',
  onThisPage: 'Sur cette page',
  published: 'Publié le {date}',
  updated: 'Mis à jour le {date}',
  tldr: 'En bref',
  faq: 'FAQ',
  related: 'Articles similaires',
  ratio: 'Format d’image',
  ratioLandscape: 'Paysage',
  ratioSquare: 'Carré',
  ratioPortrait: 'Portrait',
  ratioTallest: 'Le plus haut',
} as const satisfies Translation<typeof en>
