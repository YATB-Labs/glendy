import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Nouveautés | ${siteConfig.name}`,
  heading: `les nouveautés de ${siteConfig.name}`,
  description: 'Chaque version, avec une courte vidéo et une présentation complète par Thomas.',
  feedTitle: `Nouveautés de ${siteConfig.name}`,
  crumb: '/ nouveautés',
  subscribe: 'S’abonner',
  filter: 'Filtrer par catégorie',
  empty: 'Aucune nouveauté pour le moment.',
  draft: 'Brouillon',
  categories: 'Catégories',
  shippedIn: 'Livré dans {prs}',
  videoFormat: 'Format vidéo',
  videoLong: 'Format long · YouTube',
  videoShort: 'Format court · 9:16',
  whatsNew: 'Nouveautés',
  unread: 'Non lu',
  latest: `Dernières nouveautés de ${siteConfig.name}`,
  seeAll: 'Voir toutes les nouveautés',
} as const satisfies Translation<typeof en>
