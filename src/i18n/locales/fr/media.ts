import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Lire',
  pause: 'Pause',
  mute: 'Couper le son',
  unmute: 'Activer le son',
  volume: 'Volume',
  seek: 'Barre de lecture',
  position: '{time} sur {total}',
  speed: 'Vitesse {rate}×',
  wideView: 'Vue large',
  compactView: 'Vue compacte',
  fullScreen: 'Plein écran',
  exitFullScreen: 'Quitter le plein écran',
  cantPlay: 'Ce navigateur ne peut pas lire le format de cette vidéo. Téléchargez-la pour la regarder.',

  open: 'Ouvrir {name}',
  previousFile: 'Fichier précédent',
  nextFile: 'Fichier suivant',
  filePosition: 'Fichier {number} sur {total}',
  noPreview: 'Ce fichier ne peut pas être affiché ici. Téléchargez-le pour l’ouvrir.',
  download: 'Télécharger',
} as const satisfies Translation<typeof en>
