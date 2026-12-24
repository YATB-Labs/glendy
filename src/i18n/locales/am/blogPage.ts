import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'ብሎግ',
  pageTitle: `ብሎግ | ${siteConfig.name}`,
  description: `ቪዲዮዎችን ወደ ካሩሰሎች ስለመቀየር እና በInstagram እና በTikTok ስለማደግ ለይዘት ፈጣሪዎች የተዘጋጁ መመሪያዎች፣ ከ${siteConfig.name}።`,
  siteName: `የ${siteConfig.name} ብሎግ`,
  category: 'ምድብ',
  search: 'ጽሑፎችን ፈልግ',
  searchPlaceholder: 'ፈልግ',
  empty: 'እስካሁን ምንም ጽሑፍ የለም',
  noMatches: 'ከፍለጋዎ ጋር የሚዛመድ ጽሑፍ የለም። ሁሉንም ጽሑፎች ለማየት ማጣሪያዎቹን ያጽዱ።',
  minRead: 'የ{minutes} ደቂቃ ንባብ',
  ctaHeadline: 'ብዙ ይለጥፉ። በፍጥነት ይደጉ። ትንሽ ይድከሙ።',
  breadcrumb: 'የገጽ ዱካ',
  breadcrumbBlog: 'ብሎግ',
  contents: 'ማውጫ',
  onThisPage: 'በዚህ ገጽ ላይ',
  published: 'በ{date} ታትሟል',
  updated: 'በ{date} ተዘምኗል',
  tldr: 'ባጭሩ',
  faq: 'ተደጋጋሚ ጥያቄዎች',
  related: 'ተዛማጅ ጽሑፎች',
  ratio: 'የስፋት እና ቁመት ምጥጥን',
  ratioLandscape: 'አግድም',
  ratioSquare: 'ካሬ',
  ratioPortrait: 'ቁመታዊ',
  ratioTallest: 'ከሁሉም ረጅም',
} as const satisfies Translation<typeof en>
