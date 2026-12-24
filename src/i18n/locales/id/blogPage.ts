import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Panduan dari ${siteConfig.name} untuk kreator: cara mengubah video menjadi carousel dan berkembang di Instagram dan TikTok.`,
  siteName: `Blog ${siteConfig.name}`,
  category: 'Kategori',
  search: 'Cari artikel',
  searchPlaceholder: 'Cari',
  empty: 'Belum ada artikel',
  noMatches: 'Tidak ada artikel yang cocok dengan pencarian Anda. Hapus filter untuk melihat semua artikel.',
  minRead: '{minutes} menit baca',
  ctaHeadline: 'Posting lebih banyak. Tumbuh lebih cepat. Kerja lebih ringan.',
  breadcrumb: 'Jejak navigasi',
  breadcrumbBlog: 'blog',
  contents: 'Daftar isi',
  onThisPage: 'Di halaman ini',
  published: 'Diterbitkan {date}',
  updated: 'Diperbarui {date}',
  tldr: 'Ringkasnya',
  faq: 'Tanya jawab',
  related: 'Artikel terkait',
  ratio: 'Rasio aspek',
  ratioLandscape: 'Lanskap',
  ratioSquare: 'Persegi',
  ratioPortrait: 'Potret',
  ratioTallest: 'Paling tinggi',
} as const satisfies Translation<typeof en>
