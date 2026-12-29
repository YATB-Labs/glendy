import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Spela upp',
  pause: 'Pausa',
  mute: 'Stäng av ljudet',
  unmute: 'Slå på ljudet',
  volume: 'Volym',
  seek: 'Uppspelningsposition',
  position: '{time} av {total}',
  speed: 'Hastighet {rate}×',
  wideView: 'Bred vy',
  compactView: 'Kompakt vy',
  fullScreen: 'Helskärm',
  exitFullScreen: 'Avsluta helskärm',
  cantPlay: 'Den här webbläsaren kan inte spela upp videons format. Ladda ner videon för att titta på den.',

  open: 'Öppna {name}',
  previousFile: 'Föregående fil',
  nextFile: 'Nästa fil',
  filePosition: 'Fil {number} av {total}',
  noPreview: 'Den här filen kan inte visas här. Ladda ner den för att öppna den.',
  download: 'Ladda ner',
} as const satisfies Translation<typeof en>
