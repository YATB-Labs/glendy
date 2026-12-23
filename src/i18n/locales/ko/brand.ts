import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: '색상',
  noColors: '아직 브랜드 색상이 없어요.',
  colorList: '브랜드 색상',
  removeColor: '색상 {color} 제거',
  pickColorTitle: '색상 선택',
  pickColor: '브랜드 색상 선택',
  colorHex: '브랜드 색상 HEX 코드',
  addColor: '색상 추가',
  errorHex: '#548cff처럼 6자리 HEX 색상 코드를 입력하세요.',
  errorTooMany: '브랜드 색상은 최대 {max}개까지 저장할 수 있어요.',
  errorSave: '브랜드 키트를 저장하지 못했어요. 다시 시도해 주세요.',
  fonts: '글꼴',
  noFonts: '아직 브랜드 글꼴이 없어요.',
  fontList: '브랜드 글꼴',
  removeFont: '글꼴 {font} 제거',
  chooseFonts: '브랜드 글꼴 선택',
  pickFonts: '브랜드 글꼴 선택',
} as const satisfies Translation<typeof en>
