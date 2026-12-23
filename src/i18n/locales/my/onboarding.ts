import type { Translation } from '#/i18n/catalogs'
import { siteConfig } from '#/lib/site'
import type en from '../en/onboarding'

export default {
  pageTitle: 'ကြိုဆိုပါတယ်',
  notYou: 'သင် မဟုတ်ဘူးလား။ ထွက်ရန်',
  stepOf: 'အဆင့် {total} ဆင့်ထဲက {step}',
  saveFailed: 'သိမ်းလို့မရပါ။ ထပ်စမ်းကြည့်ပါ။',
  youTitle: `${siteConfig.name} က ကြိုဆိုပါတယ်`,
  yourName: 'သင့်အမည်',
  useCaseQuestion: 'ဘယ်သူ့အတွက် ကွန်တင့် ဖန်တီးနေတာလဲ။',
  useCaseCreator: 'ကိုယ့်အတွက်',
  useCaseCreatorHint: 'ကိုယ်တိုင် ဖန်တီးသူပါ',
  useCaseManager: 'ကိုယ်စီမံပေးနေတဲ့ ဖန်တီးသူ ဒါမှမဟုတ် ဘရန်းများ',
  useCaseManagerHint: 'အေဂျင်စီ ဒါမှမဟုတ် မန်နေဂျာ',
  referralQuestion: `${siteConfig.name} အကြောင်း ဘယ်က ကြားသိခဲ့လဲ။`,
  referralPlaceholder: 'တစ်ခုရွေးပါ',
  referralSearch: 'Google ဒါမှမဟုတ် အခြားရှာဖွေရေးဝဘ်ဆိုက်',
  referralFriend: 'သူငယ်ချင်း ဒါမှမဟုတ် လုပ်ဖော်ကိုင်ဖက်',
  referralPodcast: 'ပေါ့ဒ်ကာစ် ဒါမှမဟုတ် သတင်းလွှာ',
  referralOther: 'အခြားနေရာ',
  referralDetail: 'ဘယ်နေရာလဲ။ (မဖြည့်လည်းရ)',
  brandTitle: 'သင့်ဘရန်းကို အမည်ပေးပါ',
  brandManagerSubtitle: 'သင်စီမံပေးနေတဲ့ ပထမဆုံး ဖန်တီးသူ ဒါမှမဟုတ် ဘရန်းကို အမည်ပေးပါ။',
  brandSubtitle: `${siteConfig.name} က ဒီဘရန်းအတွက် ကွန်တင့် ဖန်တီးပေးပါမယ်။`,
  brandName: 'ဘရန်းအမည်',
  brandMoreLater: 'နောက်မှ ဘရန်းတွေ ထပ်ထည့်နိုင်ပါတယ်။',
  brandTaken: '{name} ဆိုတဲ့ ဘရန်း ရှိပြီးသားပါ။',
  connectTitle: '{brand} ရဲ့ အကောင့်တွေကို ချိတ်ဆက်ပါ',
  connectSoon: 'အကောင့်ချိတ်ဆက်မှုတွေ မကြာမီ လာပါမယ်။',
  connectSkip: 'အခု ကျော်ရန်',
} as const satisfies Translation<typeof en>
