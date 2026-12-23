import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: '顏色',
  noColors: '還沒有品牌顏色。',
  colorList: '品牌顏色',
  removeColor: '移除顏色 {color}',
  pickColorTitle: '選擇顏色',
  pickColor: '選擇品牌顏色',
  colorHex: '品牌顏色色碼',
  addColor: '新增顏色',
  errorHex: '請輸入 6 位數的十六進位色碼，例如 #548cff。',
  errorTooMany: '最多可以儲存 {max} 個品牌顏色。',
  errorSave: '無法儲存品牌工具組，請再試一次。',
  fonts: '字型',
  noFonts: '還沒有品牌字型。',
  fontList: '品牌字型',
  removeFont: '移除字型 {font}',
  chooseFonts: '選擇品牌字型',
  pickFonts: '選擇品牌字型',
} as const satisfies Translation<typeof en>
