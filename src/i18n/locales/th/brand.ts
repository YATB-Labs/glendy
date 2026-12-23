import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'สี',
  noColors: 'ยังไม่มีสีของแบรนด์',
  colorList: 'สีของแบรนด์',
  removeColor: 'นำสี {color} ออก',
  pickColorTitle: 'เลือกสี',
  pickColor: 'เลือกสีของแบรนด์',
  colorHex: 'โค้ด hex ของสีแบรนด์',
  addColor: 'เพิ่มสี',
  errorHex: 'ใส่โค้ดสี hex 6 หลัก เช่น #548cff',
  errorTooMany: 'บันทึกสีของแบรนด์ได้สูงสุด {max} สี',
  errorSave: 'บันทึกชุดแบรนด์ไม่สำเร็จ ลองอีกครั้ง',
  fonts: 'ฟอนต์',
  noFonts: 'ยังไม่มีฟอนต์ของแบรนด์',
  fontList: 'ฟอนต์ของแบรนด์',
  removeFont: 'นำฟอนต์ {font} ออก',
  chooseFonts: 'เลือกฟอนต์ของแบรนด์',
  pickFonts: 'เลือกฟอนต์ของแบรนด์',
} as const satisfies Translation<typeof en>
