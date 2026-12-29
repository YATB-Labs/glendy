import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'Phát',
  pause: 'Tạm dừng',
  mute: 'Tắt tiếng',
  unmute: 'Bật tiếng',
  volume: 'Âm lượng',
  seek: 'Vị trí phát',
  position: '{time} trên {total}',
  speed: 'Tốc độ {rate}×',
  wideView: 'Chế độ xem rộng',
  compactView: 'Chế độ xem thu gọn',
  fullScreen: 'Toàn màn hình',
  exitFullScreen: 'Thoát toàn màn hình',
  cantPlay: 'Trình duyệt này không phát được định dạng của video. Hãy tải xuống để xem.',

  open: 'Mở {name}',
  previousFile: 'Tệp trước',
  nextFile: 'Tệp tiếp theo',
  filePosition: 'Tệp {number} trên {total}',
  noPreview: 'Không thể hiển thị tệp này ở đây. Hãy tải xuống để mở.',
  download: 'Tải xuống',
} as const satisfies Translation<typeof en>
