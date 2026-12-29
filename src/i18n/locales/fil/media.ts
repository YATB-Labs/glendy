import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'I-play',
  pause: 'I-pause',
  mute: 'I-mute',
  unmute: 'I-unmute',
  volume: 'Volume',
  seek: 'Posisyon sa video',
  position: '{time} ng {total}',
  speed: 'Bilis {rate}×',
  wideView: 'Malapad na view',
  compactView: 'Compact na view',
  fullScreen: 'Full screen',
  exitFullScreen: 'Umalis sa full screen',
  cantPlay: 'Hindi mape-play ng browser na ito ang format ng video. I-download ito para mapanood.',

  open: 'Buksan ang {name}',
  previousFile: 'Nakaraang file',
  nextFile: 'Susunod na file',
  filePosition: 'File {number} ng {total}',
  noPreview: 'Hindi maipapakita rito ang file na ito. I-download ito para mabuksan.',
  download: 'I-download',
} as const satisfies Translation<typeof en>
