import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'بلاگ',
  pageTitle: `بلاگ | ${siteConfig.name}`,
  description: `ویڈیوز کو کیروسلز میں بدلنے اور Instagram اور TikTok پر آگے بڑھنے کے لیے کریئیٹرز کی رہنما تحریریں، ${siteConfig.name} کی طرف سے۔`,
  siteName: `${siteConfig.name} بلاگ`,
  category: 'زمرہ',
  search: 'پوسٹس تلاش کریں',
  searchPlaceholder: 'تلاش کریں',
  empty: 'ابھی کوئی پوسٹ نہیں',
  noMatches: 'آپ کی تلاش سے کوئی پوسٹ نہیں ملی۔ تمام پوسٹس دیکھنے کے لیے فلٹرز صاف کریں۔',
  minRead: '{minutes} منٹ کا مطالعہ',
  ctaHeadline: 'زیادہ پوسٹ کریں۔ تیزی سے بڑھیں۔ کم محنت کریں۔',
  breadcrumb: 'نیویگیشن کا راستہ',
  breadcrumbBlog: 'بلاگ',
  contents: 'فہرست',
  onThisPage: 'اس صفحے پر',
  published: 'شائع شدہ: {date}',
  updated: 'اپ ڈیٹ شدہ: {date}',
  tldr: 'خلاصہ',
  faq: 'عام سوالات',
  related: 'متعلقہ پوسٹس',
  ratio: 'چوڑائی اور اونچائی کا تناسب',
  ratioLandscape: 'لینڈ اسکیپ',
  ratioSquare: 'مربع',
  ratioPortrait: 'پورٹریٹ',
  ratioTallest: 'سب سے لمبا',
} as const satisfies Translation<typeof en>
