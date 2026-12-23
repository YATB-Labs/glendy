import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Rangi',
  noColors: 'Bado hakuna rangi za chapa.',
  colorList: 'Rangi za chapa',
  removeColor: 'Ondoa rangi {color}',
  pickColorTitle: 'Chagua rangi',
  pickColor: 'Chagua rangi ya chapa',
  colorHex: 'Msimbo wa hex wa rangi ya chapa',
  addColor: 'Ongeza rangi',
  errorHex: 'Weka msimbo wa hex wa rangi wenye herufi 6, kama #548cff.',
  errorTooMany: 'Unaweza kuhifadhi hadi rangi {max} za chapa.',
  errorSave: 'Imeshindwa kuhifadhi seti yako ya chapa. Jaribu tena.',
  fonts: 'Fonti',
  noFonts: 'Bado hakuna fonti za chapa.',
  fontList: 'Fonti za chapa',
  removeFont: 'Ondoa fonti {font}',
  chooseFonts: 'Chagua fonti za chapa',
  pickFonts: 'Chagua fonti za chapa',
} as const satisfies Translation<typeof en>
