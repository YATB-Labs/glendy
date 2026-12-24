import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'المدونة',
  pageTitle: `المدونة | ${siteConfig.name}`,
  description: `أدلة لصنّاع المحتوى حول تحويل الفيديوهات إلى كاروسيلات والنمو على Instagram وTikTok، من ${siteConfig.name}.`,
  siteName: `مدونة ${siteConfig.name}`,
  category: 'الفئة',
  search: 'البحث في المقالات',
  searchPlaceholder: 'بحث',
  empty: 'لا توجد مقالات بعد',
  noMatches: 'لا توجد مقالات تطابق بحثك. امسح عوامل التصفية لعرض كل المقالات.',
  minRead: 'وقت القراءة: {minutes} د',
  ctaHeadline: 'انشر أكثر. انمُ أسرع. اعمل أقل.',
  breadcrumb: 'مسار التنقل',
  breadcrumbBlog: 'المدونة',
  contents: 'جدول المحتويات',
  onThisPage: 'في هذه الصفحة',
  published: 'نُشر في {date}',
  updated: 'آخر تحديث في {date}',
  tldr: 'باختصار',
  faq: 'أسئلة شائعة',
  related: 'مقالات ذات صلة',
  ratio: 'نسبة العرض إلى الارتفاع',
  ratioLandscape: 'أفقي',
  ratioSquare: 'مربع',
  ratioPortrait: 'عمودي',
  ratioTallest: 'الأطول',
} as const satisfies Translation<typeof en>
