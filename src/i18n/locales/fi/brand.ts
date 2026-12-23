import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Värit',
  noColors: 'Ei vielä brändivärejä.',
  colorList: 'Brändivärit',
  removeColor: 'Poista väri {color}',
  pickColorTitle: 'Valitse väri',
  pickColor: 'Valitse brändiväri',
  colorHex: 'Brändivärin heksakoodi',
  addColor: 'Lisää väri',
  errorHex: 'Anna 6-merkkinen heksaväri, esimerkiksi #548cff.',
  errorTooMany: 'Voit tallentaa enintään {max} brändiväriä.',
  errorSave: 'Brändipaketin tallennus ei onnistunut. Yritä uudelleen.',
  fonts: 'Fontit',
  noFonts: 'Ei vielä brändifontteja.',
  fontList: 'Brändifontit',
  removeFont: 'Poista fontti {font}',
  chooseFonts: 'Valitse brändifontit',
  pickFonts: 'Valitse brändifontit',
} as const satisfies Translation<typeof en>
