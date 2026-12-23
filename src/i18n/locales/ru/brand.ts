import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Цвета',
  noColors: 'Цветов бренда пока нет.',
  colorList: 'Цвета бренда',
  removeColor: 'Удалить цвет {color}',
  pickColorTitle: 'Выберите цвет',
  pickColor: 'Выбрать цвет бренда',
  colorHex: 'HEX-код цвета бренда',
  addColor: 'Добавить цвет',
  errorHex: 'Введите 6-значный HEX-код цвета, например #548cff.',
  errorTooMany: 'Максимальное число цветов бренда: {max}.',
  errorSave: 'Не удалось сохранить бренд-кит. Попробуйте еще раз.',
  fonts: 'Шрифты',
  noFonts: 'Шрифтов бренда пока нет.',
  fontList: 'Шрифты бренда',
  removeFont: 'Удалить шрифт {font}',
  chooseFonts: 'Выберите шрифты бренда',
  pickFonts: 'Выбрать шрифты бренда',
} as const satisfies Translation<typeof en>
