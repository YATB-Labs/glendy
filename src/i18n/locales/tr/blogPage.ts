import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `${siteConfig.name}’den içerik üreticileri için videoları carousele dönüştürme, Instagram ve TikTok’ta büyüme rehberleri.`,
  siteName: `${siteConfig.name} blogu`,
  category: 'Kategori',
  search: 'Yazılarda ara',
  searchPlaceholder: 'Ara',
  empty: 'Henüz yazı yok',
  noMatches: 'Aramanla eşleşen yazı yok. Tüm yazıları görmek için filtreleri temizle.',
  minRead: '{minutes} dk okuma',
  ctaHeadline: 'Daha çok yayınla. Daha hızlı büyü. Daha az çalış.',
  breadcrumb: 'Sayfa yolu',
  breadcrumbBlog: 'blog',
  contents: 'İçindekiler',
  onThisPage: 'Bu sayfada',
  published: 'Yayınlandı: {date}',
  updated: 'Güncellendi: {date}',
  tldr: 'Kısaca',
  faq: 'SSS',
  related: 'İlgili yazılar',
  ratio: 'En boy oranı',
  ratioLandscape: 'Yatay',
  ratioSquare: 'Kare',
  ratioPortrait: 'Dikey',
  ratioTallest: 'En uzun',
} as const satisfies Translation<typeof en>
