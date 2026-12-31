import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/changelogPage'

export default {
  pageTitle: `ပြောင်းလဲမှုမှတ်တမ်း | ${siteConfig.name}`,
  heading: `${siteConfig.name} မှာ ဘာအသစ်တွေ ရှိလဲ`,
  description: 'ထုတ်ပြန်မှုတိုင်းကို ဗီဒီယိုတိုတစ်ခု၊ Thomas ရဲ့ အပြည့်အစုံ ရှင်းပြချက်တို့နဲ့အတူ ကြည့်ပါ။',
  feedTitle: `${siteConfig.name} ပြောင်းလဲမှုမှတ်တမ်း`,
  crumb: '/ ပြောင်းလဲမှုမှတ်တမ်း',
  subscribe: 'စာရင်းသွင်းရန်',
  filter: 'အမျိုးအစားအလိုက် စစ်ထုတ်ရန်',
  empty: 'ထုတ်ပြန်မှု မရှိသေးပါ။',
  draft: 'မူကြမ်း',
  categories: 'အမျိုးအစားများ',
  shippedIn: '{prs} မှာ ထည့်သွင်းခဲ့ပါတယ်',
  videoFormat: 'ဗီဒီယိုပုံစံ',
  videoLong: 'ဗီဒီယိုရှည် · YouTube',
  videoShort: 'ဗီဒီယိုတို · 9:16',
  whatsNew: 'ဘာအသစ်ရှိလဲ',
  unread: 'မဖတ်ရသေး',
  latest: `${siteConfig.name} ရဲ့ နောက်ဆုံး ထုတ်ပြန်မှုများ`,
  seeAll: 'ပြောင်းလဲမှုအားလုံး ကြည့်ရန်',
} as const satisfies Translation<typeof en>
