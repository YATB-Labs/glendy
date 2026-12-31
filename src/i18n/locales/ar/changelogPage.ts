import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `سجل التغييرات | ${siteConfig.name}`,
  heading: `الجديد في ${siteConfig.name}`,
  description: 'كل إصدار مع فيديو قصير وشرح كامل من Thomas.',
  feedTitle: `سجل تغييرات ${siteConfig.name}`,
  crumb: '/ سجل التغييرات',
  subscribe: 'اشتراك',
  filter: 'التصفية حسب الفئة',
  empty: 'لا توجد إصدارات بعد.',
  draft: 'مسودة',
  categories: 'الفئات',
  shippedIn: 'صدر ضمن {prs}',
  videoFormat: 'نوع الفيديو',
  videoLong: 'فيديو طويل · YouTube',
  videoShort: 'فيديو قصير · 9:16',
  whatsNew: 'الجديد',
  unread: 'غير مقروء',
  latest: `أحدث إصدارات ${siteConfig.name}`,
  seeAll: 'عرض سجل التغييرات كاملًا',
} as const satisfies Translation<typeof en>
