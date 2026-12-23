import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Farger',
  noColors: 'Ingen merkevarefarger ennå.',
  colorList: 'Merkevarefarger',
  removeColor: 'Fjern fargen {color}',
  pickColorTitle: 'Velg en farge',
  pickColor: 'Velg merkevarefarge',
  colorHex: 'Hex-kode for merkevarefargen',
  addColor: 'Legg til farge',
  errorHex: 'Skriv inn en sekssifret hex-kode, for eksempel #548cff.',
  errorTooMany: 'Du kan lagre opptil {max} merkevarefarger.',
  errorSave: 'Kunne ikke lagre merkevaresettet. Prøv igjen.',
  fonts: 'Skrifter',
  noFonts: 'Ingen merkevareskrifter ennå.',
  fontList: 'Merkevareskrifter',
  removeFont: 'Fjern skriften {font}',
  chooseFonts: 'Velg merkevareskrifter',
  pickFonts: 'Velg merkevareskrifter',
} as const satisfies Translation<typeof en>
