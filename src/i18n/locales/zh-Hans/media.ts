import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: '播放',
  pause: '暂停',
  mute: '静音',
  unmute: '取消静音',
  volume: '音量',
  seek: '播放进度',
  position: '{time}，共 {total}',
  speed: '速度 {rate}×',
  wideView: '宽屏视图',
  compactView: '紧凑视图',
  fullScreen: '全屏',
  exitFullScreen: '退出全屏',
  cantPlay: '此浏览器无法播放这种格式的视频。请下载后观看。',

  open: '打开 {name}',
  previousFile: '上一个文件',
  nextFile: '下一个文件',
  filePosition: '第 {number} 个文件，共 {total} 个',
  noPreview: '此文件无法在这里显示。请下载后打开。',
  download: '下载',
} as const satisfies Translation<typeof en>
