import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Colors',
  noColors: 'Encara no hi ha cap color de marca.',
  colorList: 'Colors de marca',
  removeColor: 'Treu el color {color}',
  pickColorTitle: 'Tria un color',
  pickColor: 'Tria un color de marca',
  colorHex: 'Codi hexadecimal del color de marca',
  addColor: 'Afegeix un color',
  errorHex: 'Escriu un color hexadecimal de 6 dígits, com ara #548cff.',
  errorTooMany: 'Pots desar fins a {max} colors de marca.',
  errorSave: 'No s’ha pogut desar el kit de marca. Torna-ho a provar.',
  fonts: 'Tipus de lletra',
  noFonts: 'Encara no hi ha cap tipus de lletra de marca.',
  fontList: 'Tipus de lletra de marca',
  removeFont: 'Treu el tipus de lletra {font}',
  chooseFonts: 'Tria els tipus de lletra de marca',
  pickFonts: 'Tria tipus de lletra de marca',
} as const satisfies Translation<typeof en>
