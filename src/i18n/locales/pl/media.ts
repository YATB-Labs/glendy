import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Odtwórz',
  pause: 'Wstrzymaj',
  mute: 'Wycisz',
  unmute: 'Wyłącz wyciszenie',
  volume: 'Głośność',
  seek: 'Przewijanie',
  position: '{time} z {total}',
  speed: 'Prędkość {rate}×',
  wideView: 'Szeroki widok',
  compactView: 'Kompaktowy widok',
  fullScreen: 'Pełny ekran',
  exitFullScreen: 'Zamknij pełny ekran',
  cantPlay: 'Ta przeglądarka nie odtwarza formatu tego filmu. Pobierz go, aby obejrzeć.',

  open: 'Otwórz {name}',
  previousFile: 'Poprzedni plik',
  nextFile: 'Następny plik',
  filePosition: 'Plik {number} z {total}',
  noPreview: 'Tego pliku nie można tu wyświetlić. Pobierz go, aby otworzyć.',
  download: 'Pobierz',
} as const satisfies Translation<typeof en>
