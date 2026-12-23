import type { Translation } from '#/i18n/catalogs'
import type en from '../en/support'

export default {
  email: 'အကူအညီ လိုပါသလား။ <link>{email}</link> သို့ အီးမေးလ် ပို့ပါ',
  founder: 'တည်ထောင်သူ Thomas က ကိစ္စတိုင်းကို ကိုယ်တိုင် ကိုင်တွယ်ပါတယ်။',
  bookCall: 'ဖုန်းခေါ်ဆိုမှု ကြိုတင်ချိန်းပါ',
} as const satisfies Translation<typeof en>
