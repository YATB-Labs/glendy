import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Боје',
  noColors: 'Још нема боја бренда.',
  colorList: 'Боје бренда',
  removeColor: 'Уклони боју {color}',
  pickColorTitle: 'Изаберите боју',
  pickColor: 'Изабери боју бренда',
  colorHex: 'Hex код боје бренда',
  addColor: 'Додај боју',
  errorHex: 'Унесите шестоцифрени hex код боје, на пример #548cff.',
  errorTooMany: 'Највећи број боја бренда које можете да сачувате: {max}.',
  errorSave: 'Комплет бренда није сачуван. Покушајте поново.',
  fonts: 'Фонтови',
  noFonts: 'Још нема фонтова бренда.',
  fontList: 'Фонтови бренда',
  removeFont: 'Уклони фонт {font}',
  chooseFonts: 'Изаберите фонтове бренда',
  pickFonts: 'Изабери фонтове бренда',
} as const satisfies Translation<typeof en>
