import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Redă',
  pause: 'Pauză',
  mute: 'Dezactivează sunetul',
  unmute: 'Activează sunetul',
  volume: 'Volum',
  seek: 'Derulare',
  position: '{time} din {total}',
  speed: 'Viteză {rate}×',
  wideView: 'Vizualizare largă',
  compactView: 'Vizualizare compactă',
  fullScreen: 'Ecran complet',
  exitFullScreen: 'Ieși din ecranul complet',
  cantPlay: 'Browserul nu poate reda formatul acestui videoclip. Descarcă-l ca să îl vezi.',

  open: 'Deschide {name}',
  previousFile: 'Fișierul anterior',
  nextFile: 'Fișierul următor',
  filePosition: 'Fișierul {number} din {total}',
  noPreview: 'Fișierul nu poate fi afișat aici. Descarcă-l ca să îl deschizi.',
  download: 'Descarcă',
} as const satisfies Translation<typeof en>
