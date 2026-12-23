import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Boje',
  noColors: 'Još nema boja brenda.',
  colorList: 'Boje brenda',
  removeColor: 'Ukloni boju {color}',
  pickColorTitle: 'Odaberi boju',
  pickColor: 'Odaberi boju brenda',
  colorHex: 'Heksadecimalni kôd boje brenda',
  addColor: 'Dodaj boju',
  errorHex: 'Unesi šesteroznamenkasti heksadecimalni kôd boje, npr. #548cff.',
  errorTooMany: 'Najveći broj spremljenih boja brenda: {max}.',
  errorSave: 'Spremanje kompleta brenda nije uspjelo. Pokušaj ponovno.',
  fonts: 'Fontovi',
  noFonts: 'Još nema fontova brenda.',
  fontList: 'Fontovi brenda',
  removeFont: 'Ukloni font {font}',
  chooseFonts: 'Odaberi fontove brenda',
  pickFonts: 'Odaberi fontove brenda',
} as const satisfies Translation<typeof en>
