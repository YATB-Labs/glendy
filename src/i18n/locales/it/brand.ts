import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Colori',
  noColors: 'Ancora nessun colore del brand.',
  colorList: 'Colori del brand',
  removeColor: 'Rimuovi il colore {color}',
  pickColorTitle: 'Scegli un colore',
  pickColor: 'Scegli il colore del brand',
  colorHex: 'Codice hex del colore',
  addColor: 'Aggiungi colore',
  errorHex: 'Inserisci un codice hex di 6 cifre, come #548cff.',
  errorTooMany: 'Puoi salvare fino a {max} colori del brand.',
  errorSave: 'Impossibile salvare il brand kit. Riprova.',
  fonts: 'Font',
  noFonts: 'Ancora nessun font del brand.',
  fontList: 'Font del brand',
  removeFont: 'Rimuovi il font {font}',
  chooseFonts: 'Scegli i font del brand',
  pickFonts: 'Scegli i font del brand',
} as const satisfies Translation<typeof en>
