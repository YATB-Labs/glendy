import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Farben',
  noColors: 'Noch keine Markenfarben.',
  colorList: 'Markenfarben',
  removeColor: 'Farbe {color} entfernen',
  pickColorTitle: 'Farbe wählen',
  pickColor: 'Markenfarbe wählen',
  colorHex: 'Hex-Code der Markenfarbe',
  addColor: 'Farbe hinzufügen',
  errorHex: 'Gib einen 6-stelligen Hex-Code ein, zum Beispiel #548cff.',
  errorTooMany: 'Du kannst bis zu {max} Markenfarben speichern.',
  errorSave: 'Dein Markenkit konnte nicht gespeichert werden. Versuch es noch einmal.',
  fonts: 'Schriften',
  noFonts: 'Noch keine Markenschriften.',
  fontList: 'Markenschriften',
  removeFont: 'Schrift {font} entfernen',
  chooseFonts: 'Markenschriften auswählen',
  pickFonts: 'Markenschriften wählen',
} as const satisfies Translation<typeof en>
