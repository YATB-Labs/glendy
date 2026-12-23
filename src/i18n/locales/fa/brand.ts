import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'رنگ‌ها',
  noColors: 'هنوز رنگی برای برند ندارید.',
  colorList: 'رنگ‌های برند',
  removeColor: 'حذف رنگ {color}',
  pickColorTitle: 'انتخاب رنگ',
  pickColor: 'انتخاب رنگ برند',
  colorHex: 'کد هگز رنگ برند',
  addColor: 'افزودن رنگ',
  errorHex: 'یک کد رنگ هگز 6 رقمی مثل #548cff وارد کنید.',
  errorTooMany: 'حداکثر {max} رنگ برند می‌توانید ذخیره کنید.',
  errorSave: 'کیت برند ذخیره نشد. دوباره امتحان کنید.',
  fonts: 'فونت‌ها',
  noFonts: 'هنوز فونتی برای برند ندارید.',
  fontList: 'فونت‌های برند',
  removeFont: 'حذف فونت {font}',
  chooseFonts: 'انتخاب فونت‌های برند',
  pickFonts: 'انتخاب فونت‌های برند',
} as const satisfies Translation<typeof en>
