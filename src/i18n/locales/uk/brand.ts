import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Кольори',
  noColors: 'Кольорів бренду ще немає.',
  colorList: 'Кольори бренду',
  removeColor: 'Прибрати колір {color}',
  pickColorTitle: 'Виберіть колір',
  pickColor: 'Вибрати колір бренду',
  colorHex: 'Hex-код кольору бренду',
  addColor: 'Додати колір',
  errorHex: 'Введіть 6-значний hex-код кольору, наприклад #548cff.',
  errorTooMany: 'Максимальна кількість кольорів бренду: {max}.',
  errorSave: 'Не вдалося зберегти набір бренду. Спробуйте ще раз.',
  fonts: 'Шрифти',
  noFonts: 'Шрифтів бренду ще немає.',
  fontList: 'Шрифти бренду',
  removeFont: 'Прибрати шрифт {font}',
  chooseFonts: 'Вибрати шрифти бренду',
  pickFonts: 'Виберіть шрифти бренду',
} as const satisfies Translation<typeof en>
