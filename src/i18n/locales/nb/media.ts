import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Spill av',
  pause: 'Sett på pause',
  mute: 'Slå av lyden',
  unmute: 'Slå på lyden',
  volume: 'Volum',
  seek: 'Avspillingsposisjon',
  position: '{time} av {total}',
  speed: 'Hastighet {rate}×',
  wideView: 'Bred visning',
  compactView: 'Kompakt visning',
  fullScreen: 'Fullskjerm',
  exitFullScreen: 'Avslutt fullskjerm',
  cantPlay: 'Denne nettleseren kan ikke spille av videoformatet. Last ned videoen for å se den.',

  open: 'Åpne {name}',
  previousFile: 'Forrige fil',
  nextFile: 'Neste fil',
  filePosition: 'Fil {number} av {total}',
  noPreview: 'Denne filen kan ikke vises her. Last den ned for å åpne den.',
  download: 'Last ned',
} as const satisfies Translation<typeof en>
