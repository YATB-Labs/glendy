import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `تازه‌ها | ${siteConfig.name}`,
  heading: `تازه‌های ${siteConfig.name}`,
  description: 'همه نسخه‌ها، با یک ویدیوی کوتاه و توضیح کامل از زبان Thomas.',
  feedTitle: `تازه‌های ${siteConfig.name}`,
  crumb: '/ تازه‌ها',
  subscribe: 'دنبال کردن',
  filter: 'فیلتر بر اساس دسته‌بندی',
  empty: 'هنوز نسخه‌ای منتشر نشده است.',
  draft: 'پیش‌نویس',
  categories: 'دسته‌بندی‌ها',
  shippedIn: 'منتشرشده در {prs}',
  videoFormat: 'قالب ویدیو',
  videoLong: 'بلند · YouTube',
  videoShort: 'کوتاه · 9:16',
  whatsNew: 'تازه‌ها',
  unread: 'خوانده‌نشده',
  latest: `آخرین نسخه‌های ${siteConfig.name}`,
  seeAll: 'دیدن همه تازه‌ها',
} as const satisfies Translation<typeof en>
