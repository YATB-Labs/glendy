import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Színek',
  noColors: 'Még nincsenek márkaszínek.',
  colorList: 'Márkaszínek',
  removeColor: 'Szín eltávolítása: {color}',
  pickColorTitle: 'Válassz színt',
  pickColor: 'Márkaszín kiválasztása',
  colorHex: 'A márkaszín hex kódja',
  addColor: 'Szín hozzáadása',
  errorHex: 'Adj meg egy 6 jegyű hex színkódot, például: #548cff.',
  errorTooMany: 'Legfeljebb {max} márkaszínt menthetsz.',
  errorSave: 'Nem sikerült menteni a márkakészletet. Próbáld újra.',
  fonts: 'Betűtípusok',
  noFonts: 'Még nincsenek márkabetűtípusok.',
  fontList: 'Márkabetűtípusok',
  removeFont: 'Betűtípus eltávolítása: {font}',
  chooseFonts: 'Márkabetűtípusok kiválasztása',
  pickFonts: 'Válassz márkabetűtípusokat',
} as const satisfies Translation<typeof en>
