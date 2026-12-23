import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Farby',
  noColors: 'Zatiaľ žiadne farby značky.',
  colorList: 'Farby značky',
  removeColor: 'Odobrať farbu {color}',
  pickColorTitle: 'Vyberte farbu',
  pickColor: 'Vybrať farbu značky',
  colorHex: 'Hex kód farby značky',
  addColor: 'Pridať farbu',
  errorHex: 'Zadajte 6-miestny hex kód farby, napríklad #548cff.',
  errorTooMany: 'Uložiť môžete najviac {max} farieb značky.',
  errorSave: 'Sadu značky sa nepodarilo uložiť. Skúste to znova.',
  fonts: 'Písma',
  noFonts: 'Zatiaľ žiadne písma značky.',
  fontList: 'Písma značky',
  removeFont: 'Odobrať písmo {font}',
  chooseFonts: 'Vybrať písma značky',
  pickFonts: 'Vyberte písma značky',
} as const satisfies Translation<typeof en>
