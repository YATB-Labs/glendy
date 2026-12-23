import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Màu sắc',
  noColors: 'Chưa có màu thương hiệu nào.',
  colorList: 'Màu thương hiệu',
  removeColor: 'Xóa màu {color}',
  pickColorTitle: 'Chọn màu',
  pickColor: 'Chọn màu thương hiệu',
  colorHex: 'Mã hex của màu thương hiệu',
  addColor: 'Thêm màu',
  errorHex: 'Hãy nhập mã màu hex gồm 6 ký tự, ví dụ #548cff.',
  errorTooMany: 'Bạn có thể lưu tối đa {max} màu thương hiệu.',
  errorSave: 'Không thể lưu bộ thương hiệu của bạn. Hãy thử lại.',
  fonts: 'Phông chữ',
  noFonts: 'Chưa có phông chữ thương hiệu nào.',
  fontList: 'Phông chữ thương hiệu',
  removeFont: 'Xóa phông chữ {font}',
  chooseFonts: 'Chọn phông chữ thương hiệu',
  pickFonts: 'Chọn phông chữ thương hiệu',
} as const satisfies Translation<typeof en>
