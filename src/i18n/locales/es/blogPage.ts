import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',

  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Guías de ${siteConfig.name} para creadores sobre cómo convertir videos en carruseles y crecer en Instagram y TikTok.`,
  siteName: `Blog de ${siteConfig.name}`,
  category: 'Categoría',
  search: 'Buscar artículos',
  searchPlaceholder: 'Buscar',
  empty: 'Aún no hay artículos',
  noMatches: 'Ningún artículo coincide con tu búsqueda. Quita los filtros para ver todos.',

  minRead: '{minutes} min de lectura',
  ctaHeadline: 'Publica más. Crece más rápido. Trabaja menos.',

  breadcrumb: 'Ruta de navegación',
  breadcrumbBlog: 'blog',
  contents: 'Índice',
  onThisPage: 'En esta página',
  published: 'Publicado el {date}',
  updated: 'Actualizado el {date}',
  tldr: 'En resumen',
  faq: 'Preguntas frecuentes',
  related: 'Artículos relacionados',
  ratio: 'Relación de aspecto',
  ratioLandscape: 'Horizontal',
  ratioSquare: 'Cuadrado',
  ratioPortrait: 'Retrato',
  ratioTallest: 'El más alto',
} as const satisfies Translation<typeof en>
