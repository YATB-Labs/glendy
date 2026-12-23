import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Färger',
  noColors: 'Inga varumärkesfärger än.',
  colorList: 'Varumärkesfärger',
  removeColor: 'Ta bort färgen {color}',
  pickColorTitle: 'Välj en färg',
  pickColor: 'Välj varumärkesfärg',
  colorHex: 'Hexkod för varumärkesfärg',
  addColor: 'Lägg till färg',
  errorHex: 'Ange en sexsiffrig hexkod, till exempel #548cff.',
  errorTooMany: 'Du kan spara upp till {max} varumärkesfärger.',
  errorSave: 'Det gick inte att spara ditt varumärkeskit. Försök igen.',
  fonts: 'Typsnitt',
  noFonts: 'Inga varumärkestypsnitt än.',
  fontList: 'Varumärkestypsnitt',
  removeFont: 'Ta bort typsnittet {font}',
  chooseFonts: 'Välj varumärkestypsnitt',
  pickFonts: 'Välj varumärkestypsnitt',
} as const satisfies Translation<typeof en>
