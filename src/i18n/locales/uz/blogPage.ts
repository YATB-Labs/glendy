import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'Blog',
  pageTitle: `Blog | ${siteConfig.name}`,
  description: `Mualliflar uchun ${siteConfig.name} qoʻllanmalari: videolarni karuselga aylantirish, Instagram va TikTokda oʻsish haqida.`,
  siteName: `${siteConfig.name} blogi`,
  category: 'Turkum',
  search: 'Maqolalarni qidirish',
  searchPlaceholder: 'Qidirish',
  empty: 'Hali maqola yoʻq',
  noMatches: 'Qidiruvingizga mos maqola topilmadi. Barcha maqolalarni koʻrish uchun filtrlarni tozalang.',
  minRead: '{minutes} daqiqalik oʻqish',
  ctaHeadline: 'Koʻproq joylang. Tezroq oʻsing. Kamroq ishlang.',
  breadcrumb: 'Sahifa yoʻli',
  breadcrumbBlog: 'blog',
  contents: 'Mundarija',
  onThisPage: 'Bu sahifada',
  published: 'Chop etilgan: {date}',
  updated: 'Yangilangan: {date}',
  tldr: 'Qisqacha',
  faq: 'Savol-javob',
  related: 'Oʻxshash maqolalar',
  ratio: 'Tomonlar nisbati',
  ratioLandscape: 'Albom',
  ratioSquare: 'Kvadrat',
  ratioPortrait: 'Portret',
  ratioTallest: 'Eng uzun',
} as const satisfies Translation<typeof en>
