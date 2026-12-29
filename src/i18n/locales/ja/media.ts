import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: '再生',
  pause: '一時停止',
  mute: 'ミュート',
  unmute: 'ミュートを解除',
  volume: '音量',
  seek: '再生位置',
  position: '{time} / {total}',
  speed: '再生速度{rate}×',
  wideView: 'ワイド表示',
  compactView: 'コンパクト表示',
  fullScreen: '全画面表示',
  exitFullScreen: '全画面表示を終了',
  cantPlay: 'この動画の形式は、このブラウザでは再生できません。ダウンロードしてご覧ください。',

  open: '{name}を開く',
  previousFile: '前のファイル',
  nextFile: '次のファイル',
  filePosition: 'ファイル{number} / {total}',
  noPreview: 'このファイルはここでは表示できません。ダウンロードして開いてください。',
  download: 'ダウンロード',
} as const satisfies Translation<typeof en>
