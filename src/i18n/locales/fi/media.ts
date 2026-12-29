import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Toista',
  pause: 'Keskeytä',
  mute: 'Mykistä',
  unmute: 'Poista mykistys',
  volume: 'Äänenvoimakkuus',
  seek: 'Toistokohta',
  position: '{time} / {total}',
  speed: 'Nopeus {rate}×',
  wideView: 'Leveä näkymä',
  compactView: 'Tiivis näkymä',
  fullScreen: 'Koko näyttö',
  exitFullScreen: 'Poistu koko näytön tilasta',
  cantPlay: 'Tämä selain ei pysty toistamaan videon muotoa. Lataa video, niin voit katsoa sen.',

  open: 'Avaa {name}',
  previousFile: 'Edellinen tiedosto',
  nextFile: 'Seuraava tiedosto',
  filePosition: 'Tiedosto {number} / {total}',
  noPreview: 'Tätä tiedostoa ei voi näyttää tässä. Lataa se, niin voit avata sen.',
  download: 'Lataa',
} as const satisfies Translation<typeof en>
