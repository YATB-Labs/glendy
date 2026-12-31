import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Novedades | ${siteConfig.name}`,
  heading: `novedades de ${siteConfig.name}`,
  description: 'Cada versión, con un video corto y un recorrido completo de Thomas.',
  feedTitle: `Novedades de ${siteConfig.name}`,
  crumb: '/ novedades',
  subscribe: 'Suscribirse',
  filter: 'Filtrar por categoría',
  empty: 'Aún no hay versiones.',
  draft: 'Borrador',
  categories: 'Categorías',
  shippedIn: 'Incluido en {prs}',

  videoFormat: 'Formato de video',
  videoLong: 'Video largo · YouTube',
  videoShort: 'Video corto · 9:16',

  whatsNew: 'Novedades',
  unread: 'Sin leer',
  latest: `Últimas versiones de ${siteConfig.name}`,
  seeAll: 'Ver todas las novedades',
} as const satisfies Translation<typeof en>
