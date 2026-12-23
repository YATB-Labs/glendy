import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Couleurs',
  noColors: 'Aucune couleur de marque pour le moment.',
  colorList: 'Couleurs de la marque',
  removeColor: 'Retirer la couleur {color}',
  pickColorTitle: 'Choisir une couleur',
  pickColor: 'Choisir une couleur de marque',
  colorHex: 'Code hexadécimal de la couleur de marque',
  addColor: 'Ajouter une couleur',
  errorHex: 'Saisissez un code hexadécimal à 6 caractères, comme #548cff.',
  errorTooMany: 'Vous pouvez enregistrer jusqu’à {max} couleurs de marque.',
  errorSave: 'Impossible d’enregistrer votre kit de marque. Réessayez.',
  fonts: 'Polices',
  noFonts: 'Aucune police de marque pour le moment.',
  fontList: 'Polices de la marque',
  removeFont: 'Retirer la police {font}',
  chooseFonts: 'Choisir les polices de la marque',
  pickFonts: 'Choisir des polices de marque',
} as const satisfies Translation<typeof en>
