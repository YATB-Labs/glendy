import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Guias do ${siteConfig.name} para criadores de conteúdo: como transformar vídeos em carrosséis e crescer no Instagram e no TikTok.`,
  siteName: `Blog do ${siteConfig.name}`,
  category: 'Categoria',
  search: 'Buscar artigos',
  searchPlaceholder: 'Buscar',
  empty: 'Nenhum artigo ainda',
  noMatches: 'Nenhum artigo corresponde à sua busca. Limpe os filtros para ver todos.',
  minRead: '{minutes} min de leitura',
  ctaHeadline: 'Publique mais. Cresça mais rápido. Trabalhe menos.',
  breadcrumb: 'Trilha de navegação',
  breadcrumbBlog: 'blog',
  contents: 'Índice',
  onThisPage: 'Nesta página',
  published: 'Publicado em {date}',
  updated: 'Atualizado em {date}',
  tldr: 'Resumo',
  faq: 'Perguntas frequentes',
  related: 'Artigos relacionados',
  ratio: 'Proporção',
  ratioLandscape: 'Paisagem',
  ratioSquare: 'Quadrado',
  ratioPortrait: 'Retrato',
  ratioTallest: 'O mais alto',
} as const satisfies Translation<typeof en>
