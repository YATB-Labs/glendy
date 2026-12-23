import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Kolory',
  noColors: 'Nie ma jeszcze kolorów marki.',
  colorList: 'Kolory marki',
  removeColor: 'Usuń kolor {color}',
  pickColorTitle: 'Wybierz kolor',
  pickColor: 'Wybierz kolor marki',
  colorHex: 'Kod HEX koloru marki',
  addColor: 'Dodaj kolor',
  errorHex: 'Wpisz 6-znakowy kod HEX koloru, np. #548cff.',
  errorTooMany: 'Limit zapisanych kolorów marki: {max}.',
  errorSave: 'Nie udało się zapisać zestawu marki. Spróbuj ponownie.',
  fonts: 'Czcionki',
  noFonts: 'Nie ma jeszcze czcionek marki.',
  fontList: 'Czcionki marki',
  removeFont: 'Usuń czcionkę {font}',
  chooseFonts: 'Wybierz czcionki marki',
  pickFonts: 'Wybierz czcionki marki',
} as const satisfies Translation<typeof en>
