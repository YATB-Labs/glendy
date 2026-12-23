import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'カラー',
  noColors: 'ブランドカラーはまだありません。',
  colorList: 'ブランドカラー',
  removeColor: 'カラー{color}を削除',
  pickColorTitle: 'カラーを選択',
  pickColor: 'ブランドカラーを選択',
  colorHex: 'ブランドカラーのカラーコード',
  addColor: 'カラーを追加',
  errorHex: '#548cffのような6桁のカラーコードを入力してください。',
  errorTooMany: '保存できるブランドカラーは{max}色までです。',
  errorSave: 'ブランドキットを保存できませんでした。もう一度お試しください。',
  fonts: 'フォント',
  noFonts: 'ブランドフォントはまだありません。',
  fontList: 'ブランドフォント',
  removeFont: 'フォント{font}を削除',
  chooseFonts: 'ブランドフォントを選択',
  pickFonts: 'ブランドフォントを選択',
} as const satisfies Translation<typeof en>
