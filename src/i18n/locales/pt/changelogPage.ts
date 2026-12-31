import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Novidades | ${siteConfig.name}`,
  heading: `novidades do ${siteConfig.name}`,
  description: 'Todas as atualizações, com um vídeo curto e um passo a passo completo de Thomas.',
  feedTitle: `Novidades do ${siteConfig.name}`,
  crumb: '/ novidades',
  subscribe: 'Assinar',
  filter: 'Filtrar por categoria',
  empty: 'Nenhuma atualização ainda.',
  draft: 'Rascunho',
  categories: 'Categorias',
  shippedIn: 'Lançado em {prs}',
  videoFormat: 'Formato do vídeo',
  videoLong: 'Vídeo longo · YouTube',
  videoShort: 'Vídeo curto · 9:16',
  whatsNew: 'Novidades',
  unread: 'Não lida',
  latest: `Últimas atualizações do ${siteConfig.name}`,
  seeAll: 'Ver todas as novidades',
} as const satisfies Translation<typeof en>
