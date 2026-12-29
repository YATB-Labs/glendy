import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Reproduciraj',
  pause: 'Pauziraj',
  mute: 'Isključi zvuk',
  unmute: 'Uključi zvuk',
  volume: 'Glasnoća',
  seek: 'Premotavanje',
  position: '{time} od {total}',
  speed: 'Brzina {rate}×',
  wideView: 'Široki prikaz',
  compactView: 'Kompaktni prikaz',
  fullScreen: 'Cijeli zaslon',
  exitFullScreen: 'Izađi iz cijelog zaslona',
  cantPlay: 'Ovaj preglednik ne može reproducirati format ovog videozapisa. Preuzmi ga da ga pogledaš.',

  open: 'Otvori {name}',
  previousFile: 'Prethodna datoteka',
  nextFile: 'Sljedeća datoteka',
  filePosition: 'Datoteka {number} od {total}',
  noPreview: 'Ovu datoteku nije moguće prikazati ovdje. Preuzmi je da je otvoriš.',
  download: 'Preuzmi',
} as const satisfies Translation<typeof en>
