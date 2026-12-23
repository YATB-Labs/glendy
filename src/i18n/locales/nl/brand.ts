import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Kleuren',
  noColors: 'Nog geen merkkleuren.',
  colorList: 'Merkkleuren',
  removeColor: 'Kleur {color} verwijderen',
  pickColorTitle: 'Kies een kleur',
  pickColor: 'Merkkleur kiezen',
  colorHex: 'Hexcode van merkkleur',
  addColor: 'Kleur toevoegen',
  errorHex: 'Voer een hexkleur van 6 tekens in, zoals #548cff.',
  errorTooMany: 'Je kunt maximaal {max} merkkleuren opslaan.',
  errorSave: 'Je merkkit kon niet worden opgeslagen. Probeer het opnieuw.',
  fonts: 'Lettertypen',
  noFonts: 'Nog geen merklettertypen.',
  fontList: 'Merklettertypen',
  removeFont: 'Lettertype {font} verwijderen',
  chooseFonts: 'Merklettertypen kiezen',
  pickFonts: 'Kies merklettertypen',
} as const satisfies Translation<typeof en>
