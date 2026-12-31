import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `የለውጦች መዝገብ | ${siteConfig.name}`,
  heading: `በ${siteConfig.name} ምን አዲስ ነገር አለ`,
  description: 'እያንዳንዱ አዲስ ልቀት፣ ከአጭር ቪዲዮ እና ከThomas ሙሉ ማብራሪያ ጋር።',
  feedTitle: `የ${siteConfig.name} የለውጦች መዝገብ`,
  crumb: '/ የለውጦች መዝገብ',
  subscribe: 'ተከታተል',
  filter: 'በምድብ አጣራ',
  empty: 'እስካሁን ምንም ልቀት የለም።',
  draft: 'ረቂቅ',
  categories: 'ምድቦች',
  shippedIn: 'የተለቀቀው በ{prs}',
  videoFormat: 'የቪዲዮ ቅርጸት',
  videoLong: 'ረጅም · YouTube',
  videoShort: 'አጭር · 9:16',
  whatsNew: 'ምን አዲስ አለ',
  unread: 'ያልተነበበ',
  latest: `የ${siteConfig.name} የቅርብ ጊዜ ልቀቶች`,
  seeAll: 'ሙሉ የለውጦች መዝገብ እይ',
} as const satisfies Translation<typeof en>
