import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Cores',
  noColors: 'Nenhuma cor da marca ainda.',
  colorList: 'Cores da marca',
  removeColor: 'Remover a cor {color}',
  pickColorTitle: 'Escolha uma cor',
  pickColor: 'Escolher cor da marca',
  colorHex: 'Hex da cor da marca',
  addColor: 'Adicionar cor',
  errorHex: 'Digite uma cor hex de 6 dígitos, como #548cff.',
  errorTooMany: 'Você pode salvar até {max} cores da marca.',
  errorSave: 'Não foi possível salvar seu kit de marca. Tente de novo.',
  fonts: 'Fontes',
  noFonts: 'Nenhuma fonte da marca ainda.',
  fontList: 'Fontes da marca',
  removeFont: 'Remover a fonte {font}',
  chooseFonts: 'Escolha as fontes da marca',
  pickFonts: 'Escolher fontes da marca',
} as const satisfies Translation<typeof en>
