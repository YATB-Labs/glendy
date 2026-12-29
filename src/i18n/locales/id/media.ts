import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Putar',
  pause: 'Jeda',
  mute: 'Bisukan',
  unmute: 'Bunyikan',
  volume: 'Volume',
  seek: 'Posisi pemutaran',
  position: '{time} dari {total}',
  speed: 'Kecepatan {rate}×',
  wideView: 'Tampilan lebar',
  compactView: 'Tampilan ringkas',
  fullScreen: 'Layar penuh',
  exitFullScreen: 'Keluar dari layar penuh',
  cantPlay: 'Browser ini tidak bisa memutar format video ini. Unduh untuk menontonnya.',

  open: 'Buka {name}',
  previousFile: 'File sebelumnya',
  nextFile: 'File berikutnya',
  filePosition: 'File {number} dari {total}',
  noPreview: 'File ini tidak bisa ditampilkan di sini. Unduh untuk membukanya.',
  download: 'Unduh',
} as const satisfies Translation<typeof en>
