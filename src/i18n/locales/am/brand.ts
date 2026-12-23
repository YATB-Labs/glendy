import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'ቀለሞች',
  noColors: 'እስካሁን የብራንድ ቀለም የለም።',
  colorList: 'የብራንድ ቀለሞች',
  removeColor: 'ቀለም {color}ን አስወግድ',
  pickColorTitle: 'ቀለም ይምረጡ',
  pickColor: 'የብራንድ ቀለም ምረጥ',
  colorHex: 'የብራንድ ቀለም hex ኮድ',
  addColor: 'ቀለም አክል',
  errorHex: 'እንደ #548cff ያለ ባለ 6 አሃዝ hex የቀለም ኮድ ያስገቡ።',
  errorTooMany: 'እስከ {max} የብራንድ ቀለሞች ማስቀመጥ ይችላሉ።',
  errorSave: 'የብራንድ ኪትዎን ማስቀመጥ አልተቻለም። እንደገና ይሞክሩ።',
  fonts: 'ፎንቶች',
  noFonts: 'እስካሁን የብራንድ ፎንት የለም።',
  fontList: 'የብራንድ ፎንቶች',
  removeFont: 'ፎንት {font}ን አስወግድ',
  chooseFonts: 'የብራንድ ፎንቶችን ይምረጡ',
  pickFonts: 'የብራንድ ፎንቶች ምረጥ',
} as const satisfies Translation<typeof en>
