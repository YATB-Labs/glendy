import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'وبلاگ',
  pageTitle: `وبلاگ | ${siteConfig.name}`,
  description: `راهنماهای ${siteConfig.name} برای سازندگان محتوا، درباره تبدیل ویدیو به کاروسل و رشد در Instagram و TikTok.`,
  siteName: `وبلاگ ${siteConfig.name}`,
  category: 'دسته‌بندی',
  search: 'جستجوی مطالب',
  searchPlaceholder: 'جستجو',
  empty: 'هنوز مطلبی نیست',
  noMatches: 'مطلبی با جستجوی شما پیدا نشد. برای دیدن همه مطالب، فیلترها را پاک کنید.',
  minRead: '{minutes} دقیقه مطالعه',
  ctaHeadline: 'بیشتر منتشر کنید. سریع‌تر رشد کنید. کمتر کار کنید.',
  breadcrumb: 'مسیر صفحه',
  breadcrumbBlog: 'وبلاگ',
  contents: 'فهرست مطالب',
  onThisPage: 'در این صفحه',
  published: 'انتشار: {date}',
  updated: 'به‌روزرسانی: {date}',
  tldr: 'خلاصه',
  faq: 'پرسش‌های متداول',
  related: 'مطالب مرتبط',
  ratio: 'نسبت ابعاد',
  ratioLandscape: 'افقی',
  ratioSquare: 'مربع',
  ratioPortrait: 'عمودی',
  ratioTallest: 'بلندترین',
} as const satisfies Translation<typeof en>
