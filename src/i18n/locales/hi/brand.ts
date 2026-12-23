import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'रंग',
  noColors: 'अभी कोई ब्रांड रंग नहीं है।',
  colorList: 'ब्रांड के रंग',
  removeColor: 'रंग {color} हटाएँ',
  pickColorTitle: 'रंग चुनें',
  pickColor: 'ब्रांड का रंग चुनें',
  colorHex: 'ब्रांड रंग का hex कोड',
  addColor: 'रंग जोड़ें',
  errorHex: '#548cff जैसा 6 अंकों का hex कोड डालें।',
  errorTooMany: 'ज़्यादा से ज़्यादा {max} ब्रांड रंग सेव किए जा सकते हैं।',
  errorSave: 'आपकी ब्रांड किट सेव नहीं हो पाई। फिर से कोशिश करें।',
  fonts: 'फ़ॉन्ट',
  noFonts: 'अभी कोई ब्रांड फ़ॉन्ट नहीं है।',
  fontList: 'ब्रांड के फ़ॉन्ट',
  removeFont: 'फ़ॉन्ट {font} हटाएँ',
  chooseFonts: 'ब्रांड के फ़ॉन्ट चुनें',
  pickFonts: 'ब्रांड के फ़ॉन्ट चुनें',
} as const satisfies Translation<typeof en>
