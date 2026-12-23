import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'צבעים',
  noColors: 'אין עדיין צבעי מותג.',
  colorList: 'צבעי המותג',
  removeColor: 'הסרת הצבע {color}',
  pickColorTitle: 'בחירת צבע',
  pickColor: 'בחירת צבע מותג',
  colorHex: 'קוד hex של צבע המותג',
  addColor: 'הוספת צבע',
  errorHex: 'הזינו קוד צבע hex בן 6 תווים, כמו #548cff.',
  errorTooMany: 'אפשר לשמור עד {max} צבעי מותג.',
  errorSave: 'לא ניתן היה לשמור את ערכת המותג. נסו שוב.',
  fonts: 'גופנים',
  noFonts: 'אין עדיין גופני מותג.',
  fontList: 'גופני המותג',
  removeFont: 'הסרת הגופן {font}',
  chooseFonts: 'בחירת גופני מותג',
  pickFonts: 'בחירת גופני מותג',
} as const satisfies Translation<typeof en>
