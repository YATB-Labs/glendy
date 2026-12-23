import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Barvy',
  noColors: 'Zatím žádné barvy značky.',
  colorList: 'Barvy značky',
  removeColor: 'Odebrat barvu {color}',
  pickColorTitle: 'Vyberte barvu',
  pickColor: 'Vybrat barvu značky',
  colorHex: 'Hex kód barvy značky',
  addColor: 'Přidat barvu',
  errorHex: 'Zadejte šestimístný hex kód barvy, třeba #548cff.',
  errorTooMany: 'Barev značky si můžete uložit nejvýš {max}.',
  errorSave: 'Sadu značky se nepodařilo uložit. Zkuste to znovu.',
  fonts: 'Písma',
  noFonts: 'Zatím žádná písma značky.',
  fontList: 'Písma značky',
  removeFont: 'Odebrat písmo {font}',
  chooseFonts: 'Vybrat písma značky',
  pickFonts: 'Vyberte písma značky',
} as const satisfies Translation<typeof en>
