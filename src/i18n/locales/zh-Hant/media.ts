import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: '播放',
  pause: '暫停',
  mute: '靜音',
  unmute: '取消靜音',
  volume: '音量',
  seek: '播放進度',
  position: '{time}，共 {total}',
  speed: '速度 {rate}×',
  wideView: '寬版檢視',
  compactView: '精簡檢視',
  fullScreen: '全螢幕',
  exitFullScreen: '結束全螢幕',
  cantPlay: '這個瀏覽器無法播放這種格式的影片，請下載後觀看。',

  open: '開啟 {name}',
  previousFile: '上一個檔案',
  nextFile: '下一個檔案',
  filePosition: '第 {number} 個檔案，共 {total} 個',
  noPreview: '這個檔案無法在這裡顯示，請下載後開啟。',
  download: '下載',
} as const satisfies Translation<typeof en>
