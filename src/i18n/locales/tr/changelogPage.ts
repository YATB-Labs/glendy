import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `Sürüm notları | ${siteConfig.name}`,
  heading: `${siteConfig.name}’de yeni neler var`,
  description: 'Her sürüm, kısa bir video ve Thomas’ın ayrıntılı anlatımıyla.',
  feedTitle: `${siteConfig.name} sürüm notları`,
  crumb: '/ sürüm notları',
  subscribe: 'Abone ol',
  filter: 'Kategoriye göre filtrele',
  empty: 'Henüz sürüm yok.',
  draft: 'Taslak',
  categories: 'Kategoriler',
  shippedIn: 'Yayınlandığı PR: {prs}',
  videoFormat: 'Video biçimi',
  videoLong: 'Uzun video · YouTube',
  videoShort: 'Kısa video · 9:16',
  whatsNew: 'Yenilikler',
  unread: 'Okunmadı',
  latest: `${siteConfig.name}’nin son sürümleri`,
  seeAll: 'Tüm sürüm notlarını gör',
} as const satisfies Translation<typeof en>
