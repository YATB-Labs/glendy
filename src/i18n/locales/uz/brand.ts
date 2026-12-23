import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Ranglar',
  noColors: 'Hali brend ranglari yoʻq.',
  colorList: 'Brend ranglari',
  removeColor: '{color} rangini olib tashlash',
  pickColorTitle: 'Rang tanlang',
  pickColor: 'Brend rangini tanlash',
  colorHex: 'Brend rangining hex kodi',
  addColor: 'Rang qoʻshish',
  errorHex: '6 xonali hex rang kodini kiriting, masalan, #548cff.',
  errorTooMany: 'Koʻpi bilan {max} ta brend rangini saqlash mumkin.',
  errorSave: 'Brend toʻplamingizni saqlab boʻlmadi. Qayta urinib koʻring.',
  fonts: 'Shriftlar',
  noFonts: 'Hali brend shriftlari yoʻq.',
  fontList: 'Brend shriftlari',
  removeFont: '{font} shriftini olib tashlash',
  chooseFonts: 'Brend shriftlarini tanlash',
  pickFonts: 'Brend shriftlarini tanlang',
} as const satisfies Translation<typeof en>
