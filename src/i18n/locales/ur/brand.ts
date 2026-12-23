import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'رنگ',
  noColors: 'ابھی برانڈ کا کوئی رنگ نہیں۔',
  colorList: 'برانڈ کے رنگ',
  removeColor: 'رنگ {color} ہٹائیں',
  pickColorTitle: 'رنگ منتخب کریں',
  pickColor: 'برانڈ کا رنگ منتخب کریں',
  colorHex: 'برانڈ کے رنگ کا ہیکس کوڈ',
  addColor: 'رنگ شامل کریں',
  errorHex: '6 ہندسوں کا ہیکس رنگ درج کریں، جیسے #548cff۔',
  errorTooMany: 'آپ برانڈ کے زیادہ سے زیادہ {max} رنگ محفوظ کر سکتے ہیں۔',
  errorSave: 'آپ کی برانڈ کٹ محفوظ نہیں ہو سکی۔ دوبارہ کوشش کریں۔',
  fonts: 'فونٹس',
  noFonts: 'ابھی برانڈ کا کوئی فونٹ نہیں۔',
  fontList: 'برانڈ کے فونٹس',
  removeFont: 'فونٹ {font} ہٹائیں',
  chooseFonts: 'برانڈ کے فونٹس منتخب کریں',
  pickFonts: 'برانڈ کے فونٹس منتخب کریں',
} as const satisfies Translation<typeof en>
