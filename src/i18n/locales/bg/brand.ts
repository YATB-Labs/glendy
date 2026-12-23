import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Цветове',
  noColors: 'Все още няма цветове на бранда.',
  colorList: 'Цветове на бранда',
  removeColor: 'Премахване на цвят {color}',
  pickColorTitle: 'Избор на цвят',
  pickColor: 'Избор на цвят на бранда',
  colorHex: 'Hex код на цвета на бранда',
  addColor: 'Добавяне на цвят',
  errorHex: 'Въведете 6-знаков hex код на цвят, например #548cff.',
  errorTooMany: 'Можете да запазите най-много {max} цвята на бранда.',
  errorSave: 'Бранд китът не беше запазен. Опитайте отново.',
  fonts: 'Шрифтове',
  noFonts: 'Все още няма шрифтове на бранда.',
  fontList: 'Шрифтове на бранда',
  removeFont: 'Премахване на шрифта {font}',
  chooseFonts: 'Избор на шрифтове на бранда',
  pickFonts: 'Изберете шрифтове на бранда',
} as const satisfies Translation<typeof en>
