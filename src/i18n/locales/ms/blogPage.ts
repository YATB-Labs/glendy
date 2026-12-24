import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Panduan daripada ${siteConfig.name} untuk pencipta kandungan tentang cara menukar video kepada karusel dan berkembang di Instagram dan TikTok.`,
  siteName: `Blog ${siteConfig.name}`,
  category: 'Kategori',
  search: 'Cari artikel',
  searchPlaceholder: 'Cari',
  empty: 'Belum ada artikel',
  noMatches: 'Tiada artikel sepadan dengan carian anda. Kosongkan penapis untuk melihat semua artikel.',
  minRead: '{minutes} minit bacaan',
  ctaHeadline: 'Lebih banyak siaran. Lebih cepat berkembang. Kurang kerja.',
  breadcrumb: 'Laluan navigasi',
  breadcrumbBlog: 'blog',
  contents: 'Isi kandungan',
  onThisPage: 'Pada halaman ini',
  published: 'Diterbitkan {date}',
  updated: 'Dikemas kini {date}',
  tldr: 'Ringkasan',
  faq: 'Soalan lazim',
  related: 'Artikel berkaitan',
  ratio: 'Nisbah aspek',
  ratioLandscape: 'Landskap',
  ratioSquare: 'Segi empat sama',
  ratioPortrait: 'Potret',
  ratioTallest: 'Paling tinggi',
} as const satisfies Translation<typeof en>
