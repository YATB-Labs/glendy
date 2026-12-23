import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Renkler',
  noColors: 'Henüz marka rengi yok.',
  colorList: 'Marka renkleri',
  removeColor: '{color} rengini kaldır',
  pickColorTitle: 'Renk seç',
  pickColor: 'Marka rengi seç',
  colorHex: 'Marka renginin hex kodu',
  addColor: 'Renk ekle',
  errorHex: '#548cff gibi 6 haneli bir hex renk kodu gir.',
  errorTooMany: 'En fazla {max} marka rengi kaydedebilirsin.',
  errorSave: 'Marka kitin kaydedilemedi. Tekrar dene.',
  fonts: 'Yazı tipleri',
  noFonts: 'Henüz marka yazı tipi yok.',
  fontList: 'Marka yazı tipleri',
  removeFont: '{font} yazı tipini kaldır',
  chooseFonts: 'Marka yazı tiplerini seç',
  pickFonts: 'Marka yazı tiplerini seç',
} as const satisfies Translation<typeof en>
