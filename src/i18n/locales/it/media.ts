import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Riproduci',
  pause: 'Pausa',
  mute: 'Disattiva audio',
  unmute: 'Attiva audio',
  volume: 'Volume',
  seek: 'Barra di avanzamento',
  position: '{time} di {total}',
  speed: 'Velocità {rate}×',
  wideView: 'Vista ampia',
  compactView: 'Vista compatta',
  fullScreen: 'Schermo intero',
  exitFullScreen: 'Esci da schermo intero',
  cantPlay: 'Questo browser non può riprodurre il formato di questo video. Scaricalo per guardarlo.',

  open: 'Apri {name}',
  previousFile: 'File precedente',
  nextFile: 'File successivo',
  filePosition: 'File {number} di {total}',
  noPreview: 'Questo file non si può mostrare qui. Scaricalo per aprirlo.',
  download: 'Scarica',
} as const satisfies Translation<typeof en>
