import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'ਰੰਗ',
  noColors: 'ਹਾਲੇ ਕੋਈ ਬ੍ਰਾਂਡ ਰੰਗ ਨਹੀਂ।',
  colorList: 'ਬ੍ਰਾਂਡ ਦੇ ਰੰਗ',
  removeColor: 'ਰੰਗ {color} ਹਟਾਓ',
  pickColorTitle: 'ਰੰਗ ਚੁਣੋ',
  pickColor: 'ਬ੍ਰਾਂਡ ਦਾ ਰੰਗ ਚੁਣੋ',
  colorHex: 'ਬ੍ਰਾਂਡ ਰੰਗ ਦਾ ਹੈਕਸ',
  addColor: 'ਰੰਗ ਜੋੜੋ',
  errorHex: '6 ਅੰਕਾਂ ਦਾ ਹੈਕਸ ਰੰਗ ਭਰੋ, ਜਿਵੇਂ #548cff।',
  errorTooMany: 'ਤੁਸੀਂ ਵੱਧ ਤੋਂ ਵੱਧ {max} ਬ੍ਰਾਂਡ ਰੰਗ ਸੇਵ ਕਰ ਸਕਦੇ ਹੋ।',
  errorSave: 'ਤੁਹਾਡੀ ਬ੍ਰਾਂਡ ਕਿੱਟ ਸੇਵ ਨਹੀਂ ਹੋ ਸਕੀ। ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ।',
  fonts: 'ਫ਼ੌਂਟ',
  noFonts: 'ਹਾਲੇ ਕੋਈ ਬ੍ਰਾਂਡ ਫ਼ੌਂਟ ਨਹੀਂ।',
  fontList: 'ਬ੍ਰਾਂਡ ਦੇ ਫ਼ੌਂਟ',
  removeFont: 'ਫ਼ੌਂਟ {font} ਹਟਾਓ',
  chooseFonts: 'ਬ੍ਰਾਂਡ ਦੇ ਫ਼ੌਂਟ ਚੁਣੋ',
  pickFonts: 'ਬ੍ਰਾਂਡ ਦੇ ਫ਼ੌਂਟ ਚੁਣੋ',
} as const satisfies Translation<typeof en>
