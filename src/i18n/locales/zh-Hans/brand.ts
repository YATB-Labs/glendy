import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: '颜色',
  noColors: '还没有品牌颜色。',
  colorList: '品牌颜色',
  removeColor: '移除颜色 {color}',
  pickColorTitle: '选择颜色',
  pickColor: '选择品牌颜色',
  colorHex: '品牌颜色十六进制值',
  addColor: '添加颜色',
  errorHex: '请输入 6 位十六进制颜色值，例如 #548cff。',
  errorTooMany: '最多可以保存 {max} 种品牌颜色。',
  errorSave: '无法保存你的品牌工具箱。请重试。',
  fonts: '字体',
  noFonts: '还没有品牌字体。',
  fontList: '品牌字体',
  removeFont: '移除字体 {font}',
  chooseFonts: '选择品牌字体',
  pickFonts: '选择品牌字体',
} as const satisfies Translation<typeof en>
