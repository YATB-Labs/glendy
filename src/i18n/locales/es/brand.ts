import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Colores',
  noColors: 'Todavía no hay colores de marca.',
  colorList: 'Colores de marca',
  removeColor: 'Quitar el color {color}',
  pickColorTitle: 'Elige un color',
  pickColor: 'Elegir color de marca',
  colorHex: 'Código hexadecimal del color de marca',
  addColor: 'Añadir color',
  errorHex: 'Introduce un color hexadecimal de 6 dígitos, como #548cff.',
  errorTooMany: 'Puedes guardar hasta {max} colores de marca.',
  errorSave: 'No se pudo guardar tu kit de marca. Inténtalo de nuevo.',

  fonts: 'Fuentes',
  noFonts: 'Todavía no hay fuentes de marca.',
  fontList: 'Fuentes de marca',
  removeFont: 'Quitar la fuente {font}',
  chooseFonts: 'Elegir fuentes de marca',
  pickFonts: 'Elige fuentes de marca',
} as const satisfies Translation<typeof en>
