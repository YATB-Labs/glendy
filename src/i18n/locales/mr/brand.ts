import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'रंग',
  noColors: 'अजून ब्रँडचे रंग नाहीत.',
  colorList: 'ब्रँडचे रंग',
  removeColor: '{color} रंग काढा',
  pickColorTitle: 'रंग निवडा',
  pickColor: 'ब्रँडचा रंग निवडा',
  colorHex: 'ब्रँडच्या रंगाचा हेक्स कोड',
  addColor: 'रंग जोडा',
  errorHex: '#548cff सारखा 6 अंकी हेक्स रंग टाका.',
  errorTooMany: 'तुम्ही ब्रँडचे जास्तीत जास्त {max} रंग सेव्ह करू शकता.',
  errorSave: 'तुमचे ब्रँड किट सेव्ह करता आले नाही. पुन्हा प्रयत्न करा.',
  fonts: 'फॉन्ट',
  noFonts: 'अजून ब्रँडचे फॉन्ट नाहीत.',
  fontList: 'ब्रँडचे फॉन्ट',
  removeFont: '{font} फॉन्ट काढा',
  chooseFonts: 'ब्रँडचे फॉन्ट निवडा',
  pickFonts: 'ब्रँडचे फॉन्ट निवडा',
} as const satisfies Translation<typeof en>
