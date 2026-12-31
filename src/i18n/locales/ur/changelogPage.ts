import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `نئی تبدیلیاں | ${siteConfig.name}`,
  heading: `${siteConfig.name} میں نیا کیا ہے`,
  description: 'ہر ریلیز، ایک مختصر ویڈیو اور Thomas کی مکمل وضاحت کے ساتھ۔',
  feedTitle: `${siteConfig.name} کی نئی تبدیلیاں`,
  crumb: '/ نئی تبدیلیاں',
  subscribe: 'سبسکرائب کریں',
  filter: 'زمرے کے لحاظ سے فلٹر کریں',
  empty: 'ابھی کوئی ریلیز نہیں۔',
  draft: 'ڈرافٹ',
  categories: 'زمرے',
  shippedIn: '{prs} میں جاری ہوا',
  videoFormat: 'ویڈیو فارمیٹ',
  videoLong: 'لمبی ویڈیو · YouTube',
  videoShort: 'مختصر ویڈیو · 9:16',
  whatsNew: 'نیا کیا ہے',
  unread: 'نہیں پڑھا',
  latest: `${siteConfig.name} کی تازہ ترین ریلیزز`,
  seeAll: 'تمام تبدیلیاں دیکھیں',
} as const satisfies Translation<typeof en>
