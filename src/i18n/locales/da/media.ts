import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Afspil',
  pause: 'Sæt på pause',
  mute: 'Slå lyden fra',
  unmute: 'Slå lyden til',
  volume: 'Lydstyrke',
  seek: 'Afspilningsposition',
  position: '{time} af {total}',
  speed: 'Hastighed {rate}×',
  wideView: 'Bred visning',
  compactView: 'Kompakt visning',
  fullScreen: 'Fuld skærm',
  exitFullScreen: 'Afslut fuld skærm',
  cantPlay: 'Denne browser kan ikke afspille videoens format. Download videoen for at se den.',

  open: 'Åbn {name}',
  previousFile: 'Forrige fil',
  nextFile: 'Næste fil',
  filePosition: 'Fil {number} af {total}',
  noPreview: 'Denne fil kan ikke vises her. Download den for at åbne den.',
  download: 'Download',
} as const satisfies Translation<typeof en>
