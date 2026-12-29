import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Cheza',
  pause: 'Sitisha',
  mute: 'Zima sauti',
  unmute: 'Washa sauti',
  volume: 'Kiwango cha sauti',
  seek: 'Nafasi ya uchezaji',
  position: '{time} kati ya {total}',
  speed: 'Kasi {rate}×',
  wideView: 'Mwonekano mpana',
  compactView: 'Mwonekano mdogo',
  fullScreen: 'Skrini nzima',
  exitFullScreen: 'Ondoka kwenye skrini nzima',
  cantPlay: 'Kivinjari hiki hakiwezi kucheza muundo wa video hii. Ipakue ili uitazame.',

  open: 'Fungua {name}',
  previousFile: 'Faili iliyotangulia',
  nextFile: 'Faili inayofuata',
  filePosition: 'Faili ya {number} kati ya {total}',
  noPreview: 'Faili hii haiwezi kuonyeshwa hapa. Ipakue ili uifungue.',
  download: 'Pakua',
} as const satisfies Translation<typeof en>
