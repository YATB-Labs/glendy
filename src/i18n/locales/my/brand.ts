import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'အရောင်များ',
  noColors: 'ဘရန်းအရောင် မရှိသေးပါ။',
  colorList: 'ဘရန်းအရောင်များ',
  removeColor: '{color} အရောင်ကို ဖယ်ရန်',
  pickColorTitle: 'အရောင်တစ်ခု ရွေးပါ',
  pickColor: 'ဘရန်းအရောင် ရွေးရန်',
  colorHex: 'ဘရန်းအရောင် hex ကုဒ်',
  addColor: 'အရောင်ထည့်ရန်',
  errorHex: '#548cff လိုမျိုး ဂဏန်း 6 လုံးပါ hex အရောင်ကုဒ်ကို ထည့်ပါ။',
  errorTooMany: 'ဘရန်းအရောင် {max} ခုအထိ သိမ်းနိုင်ပါတယ်။',
  errorSave: 'ဘရန်းကစ်ကို သိမ်းလို့မရပါ။ ထပ်စမ်းကြည့်ပါ။',
  fonts: 'ဖောင့်များ',
  noFonts: 'ဘရန်းဖောင့် မရှိသေးပါ။',
  fontList: 'ဘရန်းဖောင့်များ',
  removeFont: '{font} ဖောင့်ကို ဖယ်ရန်',
  chooseFonts: 'ဘရန်းဖောင့်များ ရွေးရန်',
  pickFonts: 'ဘရန်းဖောင့်များ ရွေးပါ',
} as const satisfies Translation<typeof en>
