import type { Translation } from '#/i18n/catalogs'
import type en from '../en/brand'

export default {
  colors: 'Warna',
  noColors: 'Belum ada warna jenama.',
  colorList: 'Warna jenama',
  removeColor: 'Alih keluar warna {color}',
  pickColorTitle: 'Pilih warna',
  pickColor: 'Pilih warna jenama',
  colorHex: 'Kod hex warna jenama',
  addColor: 'Tambah warna',
  errorHex: 'Masukkan warna hex 6 digit seperti #548cff.',
  errorTooMany: 'Anda boleh menyimpan sehingga {max} warna jenama.',
  errorSave: 'Kit jenama anda tidak dapat disimpan. Cuba lagi.',
  fonts: 'Fon',
  noFonts: 'Belum ada fon jenama.',
  fontList: 'Fon jenama',
  removeFont: 'Alih keluar fon {font}',
  chooseFonts: 'Pilih fon jenama',
  pickFonts: 'Pilih fon jenama',
} as const satisfies Translation<typeof en>
