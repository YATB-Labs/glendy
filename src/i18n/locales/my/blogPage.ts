import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/blogPage'

export default {
  navBlog: 'ဘလော့ဂ်',
  pageTitle: `ဘလော့ဂ် | ${siteConfig.name}`,
  description: `ဗီဒီယိုတွေကို ကာရိုဆယ်အဖြစ် ပြောင်းနည်းနဲ့ Instagram၊ TikTok မှာ တိုးတက်နည်းတွေအကြောင်း ကွန်တင့်ဖန်တီးသူတွေအတွက် ${siteConfig.name} ရဲ့ လမ်းညွှန်များ။`,
  siteName: `${siteConfig.name} ဘလော့ဂ်`,
  category: 'အမျိုးအစား',
  search: 'ဆောင်းပါးများ ရှာရန်',
  searchPlaceholder: 'ရှာရန်',
  empty: 'ဆောင်းပါး မရှိသေးပါ',
  noMatches: 'သင်ရှာတာနဲ့ ကိုက်ညီတဲ့ ဆောင်းပါး မရှိပါ။ ဆောင်းပါးအားလုံးကို ကြည့်ဖို့ စစ်ထုတ်မှုတွေကို ရှင်းပါ။',
  minRead: 'ဖတ်ချိန် {minutes} မိနစ်',
  ctaHeadline: 'ပိုတင်ပါ။ ပိုမြန်မြန် တိုးတက်ပါ။ အလုပ်လျှော့ပါ။',
  breadcrumb: 'လမ်းကြောင်းပြ',
  breadcrumbBlog: 'ဘလော့ဂ်',
  contents: 'မာတိကာ',
  onThisPage: 'ဒီစာမျက်နှာမှာ',
  published: 'ထုတ်ဝေတဲ့ရက် {date}',
  updated: 'ပြင်ဆင်တဲ့ရက် {date}',
  tldr: 'အနှစ်ချုပ်',
  faq: 'အမေးအဖြေများ',
  related: 'ဆက်စပ်ဆောင်းပါးများ',
  ratio: 'ပုံအချိုးအစား',
  ratioLandscape: 'အလျားလိုက်',
  ratioSquare: 'စတုရန်း',
  ratioPortrait: 'ထောင်လိုက်',
  ratioTallest: 'အမြင့်ဆုံး',
} as const satisfies Translation<typeof en>
