import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Farver',
  noColors: 'Ingen brandfarver endnu.',
  colorList: 'Brandfarver',
  removeColor: 'Fjern farven {color}',
  pickColorTitle: 'Vælg en farve',
  pickColor: 'Vælg brandfarve',
  colorHex: 'Hex-kode for brandfarve',
  addColor: 'Tilføj farve',
  errorHex: 'Indtast en hex-farve på 6 tegn som #548cff.',
  errorTooMany: 'Du kan gemme op til {max} brandfarver.',
  errorSave: 'Dit brandkit kunne ikke gemmes. Prøv igen.',
  fonts: 'Skrifttyper',
  noFonts: 'Ingen brandskrifttyper endnu.',
  fontList: 'Brandskrifttyper',
  removeFont: 'Fjern skrifttypen {font}',
  chooseFonts: 'Vælg brandskrifttyper',
  pickFonts: 'Vælg brandskrifttyper',
} as const satisfies Translation<typeof en>
