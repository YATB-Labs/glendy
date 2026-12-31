import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Log perubahan | ${siteConfig.name}`,
  heading: `yang baharu di ${siteConfig.name}`,
  description: 'Setiap keluaran, dengan video ringkas dan panduan penuh daripada Thomas.',
  feedTitle: `Log perubahan ${siteConfig.name}`,
  crumb: '/ log perubahan',
  subscribe: 'Langgan',
  filter: 'Tapis mengikut kategori',
  empty: 'Belum ada keluaran.',
  draft: 'Draf',
  categories: 'Kategori',
  shippedIn: 'Dikeluarkan dalam {prs}',
  videoFormat: 'Format video',
  videoLong: 'Video panjang · YouTube',
  videoShort: 'Video pendek · 9:16',
  whatsNew: 'Yang baharu',
  unread: 'Belum dibaca',
  latest: `Keluaran terkini di ${siteConfig.name}`,
  seeAll: 'Lihat log perubahan penuh',
} as const satisfies Translation<typeof en>
