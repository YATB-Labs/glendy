import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Main',
  pause: 'Jeda',
  mute: 'Redam',
  unmute: 'Nyahredam',
  volume: 'Kelantangan',
  seek: 'Kedudukan main balik',
  position: '{time} daripada {total}',
  speed: 'Kelajuan {rate}×',
  wideView: 'Paparan lebar',
  compactView: 'Paparan padat',
  fullScreen: 'Skrin penuh',
  exitFullScreen: 'Keluar daripada skrin penuh',
  cantPlay: 'Pelayar ini tidak dapat memainkan format video ini. Muat turun untuk menontonnya.',

  open: 'Buka {name}',
  previousFile: 'Fail sebelumnya',
  nextFile: 'Fail seterusnya',
  filePosition: 'Fail {number} daripada {total}',
  noPreview: 'Fail ini tidak dapat dipaparkan di sini. Muat turun untuk membukanya.',
  download: 'Muat turun',
} as const satisfies Translation<typeof en>
