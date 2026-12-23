import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Culori',
  noColors: 'Încă nu ai culori de brand.',
  colorList: 'Culorile brandului',
  removeColor: 'Elimină culoarea {color}',
  pickColorTitle: 'Alege o culoare',
  pickColor: 'Alege culoarea brandului',
  colorHex: 'Codul hex al culorii',
  addColor: 'Adaugă culoarea',
  errorHex: 'Introdu o culoare hex de 6 caractere, ca #548cff.',
  errorTooMany: 'Poți salva cel mult {max} culori de brand.',
  errorSave: 'Kitul de brand nu a putut fi salvat. Încearcă din nou.',
  fonts: 'Fonturi',
  noFonts: 'Încă nu ai fonturi de brand.',
  fontList: 'Fonturile brandului',
  removeFont: 'Elimină fontul {font}',
  chooseFonts: 'Alege fonturile brandului',
  pickFonts: 'Alege fonturile brandului',
} as const satisfies Translation<typeof en>
