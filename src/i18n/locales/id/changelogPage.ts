import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Log perubahan | ${siteConfig.name}`,
  heading: `yang baru di ${siteConfig.name}`,
  description: 'Setiap rilis, dengan video singkat dan panduan lengkap dari Thomas.',
  feedTitle: `Log perubahan ${siteConfig.name}`,
  crumb: '/ log perubahan',
  subscribe: 'Berlangganan',
  filter: 'Filter menurut kategori',
  empty: 'Belum ada rilis.',
  draft: 'Draf',
  categories: 'Kategori',
  shippedIn: 'Dirilis di {prs}',
  videoFormat: 'Format video',
  videoLong: 'Video panjang · YouTube',
  videoShort: 'Video pendek · 9:16',
  whatsNew: 'Yang baru',
  unread: 'Belum dibaca',
  latest: `Rilis terbaru di ${siteConfig.name}`,
  seeAll: 'Lihat semua log perubahan',
} as const satisfies Translation<typeof en>
