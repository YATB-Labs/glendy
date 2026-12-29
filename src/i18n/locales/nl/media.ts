import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Afspelen',
  pause: 'Pauzeren',
  mute: 'Dempen',
  unmute: 'Geluid aanzetten',
  volume: 'Volume',
  seek: 'Afspeelpositie',
  position: '{time} van {total}',
  speed: 'Snelheid {rate}×',
  wideView: 'Brede weergave',
  compactView: 'Compacte weergave',
  fullScreen: 'Volledig scherm',
  exitFullScreen: 'Volledig scherm sluiten',
  cantPlay: 'Deze browser kan het formaat van deze video niet afspelen. Download de video om die te bekijken.',

  open: '{name} openen',
  previousFile: 'Vorig bestand',
  nextFile: 'Volgend bestand',
  filePosition: 'Bestand {number} van {total}',
  noPreview: 'Dit bestand kan hier niet worden getoond. Download het om het te openen.',
  download: 'Downloaden',
} as const satisfies Translation<typeof en>
