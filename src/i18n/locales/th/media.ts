import type { Translation } from '#/i18n/catalogs'
import type en from '../en/media'

export default {
  play: 'เล่น',
  pause: 'หยุดชั่วคราว',
  mute: 'ปิดเสียง',
  unmute: 'เปิดเสียง',
  volume: 'ระดับเสียง',
  seek: 'ตำแหน่งการเล่น',
  position: '{time} จาก {total}',
  speed: 'ความเร็ว {rate}×',
  wideView: 'มุมมองกว้าง',
  compactView: 'มุมมองกะทัดรัด',
  fullScreen: 'เต็มหน้าจอ',
  exitFullScreen: 'ออกจากโหมดเต็มหน้าจอ',
  cantPlay: 'เบราว์เซอร์นี้เล่นวิดีโอรูปแบบนี้ไม่ได้ ดาวน์โหลดเพื่อดูวิดีโอ',

  open: 'เปิด {name}',
  previousFile: 'ไฟล์ก่อนหน้า',
  nextFile: 'ไฟล์ถัดไป',
  filePosition: 'ไฟล์ที่ {number} จาก {total}',
  noPreview: 'แสดงไฟล์นี้ที่นี่ไม่ได้ ดาวน์โหลดเพื่อเปิดไฟล์',
  download: 'ดาวน์โหลด',
} as const satisfies Translation<typeof en>
