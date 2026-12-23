import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'రంగులు',
  noColors: 'ఇంకా బ్రాండ్ రంగులు లేవు.',
  colorList: 'బ్రాండ్ రంగులు',
  removeColor: '{color} రంగును తీసివేయండి',
  pickColorTitle: 'రంగును ఎంచుకోండి',
  pickColor: 'బ్రాండ్ రంగును ఎంచుకోండి',
  colorHex: 'బ్రాండ్ రంగు హెక్స్ కోడ్',
  addColor: 'రంగును జోడించండి',
  errorHex: '#548cff లాంటి 6 అక్షరాల హెక్స్ రంగు కోడ్‌ను ఎంటర్ చేయండి.',
  errorTooMany: 'మీరు గరిష్ఠంగా {max} బ్రాండ్ రంగులను సేవ్ చేయవచ్చు.',
  errorSave: 'మీ బ్రాండ్ కిట్‌ను సేవ్ చేయలేకపోయాం. మళ్లీ ప్రయత్నించండి.',
  fonts: 'ఫాంట్‌లు',
  noFonts: 'ఇంకా బ్రాండ్ ఫాంట్‌లు లేవు.',
  fontList: 'బ్రాండ్ ఫాంట్‌లు',
  removeFont: '{font} ఫాంట్‌ను తీసివేయండి',
  chooseFonts: 'బ్రాండ్ ఫాంట్‌లను ఎంచుకోండి',
  pickFonts: 'బ్రాండ్ ఫాంట్‌లను ఎంచుకోండి',
} as const satisfies Translation<typeof en>
