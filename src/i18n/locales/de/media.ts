import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Abspielen',
  pause: 'Pausieren',
  mute: 'Stummschalten',
  unmute: 'Ton einschalten',
  volume: 'Lautstärke',
  seek: 'Wiedergabeposition',
  position: '{time} von {total}',
  speed: 'Tempo {rate}×',
  wideView: 'Breite Ansicht',
  compactView: 'Kompakte Ansicht',
  fullScreen: 'Vollbild',
  exitFullScreen: 'Vollbild beenden',
  cantPlay: 'Dieser Browser kann das Format dieses Videos nicht abspielen. Lade es herunter, um es anzusehen.',

  open: '{name} öffnen',
  previousFile: 'Vorherige Datei',
  nextFile: 'Nächste Datei',
  filePosition: 'Datei {number} von {total}',
  noPreview: 'Diese Datei kann hier nicht angezeigt werden. Lade sie herunter, um sie zu öffnen.',
  download: 'Herunterladen',
} as const satisfies Translation<typeof en>
